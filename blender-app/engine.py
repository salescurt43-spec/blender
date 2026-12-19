#!/usr/bin/env python
"""Persistent Blender engine bridge.

Runs the real Blender engine (bpy) as a long-lived subprocess and speaks a
JSON-line protocol: commands arrive on stdin, replies go to the protocol
file descriptor (default fd 3) so Blender's own stdout chatter (render
progress etc.) can never corrupt the protocol stream.

This is the actual Blender Python API — the same codebase as the Blender
repository this app lives in — running headless with Cycles (CPU).
"""

import io
import json
import math
import os
import sys
import time
import traceback

# --- protocol setup (before anything can write to stdout) -----------------
PROTO_FD = int(os.environ.get("BLENDER_PROTO_FD", "3"))
try:
    PROTO_OUT = os.fdopen(PROTO_FD, "w", encoding="utf-8", buffering=1)
except OSError:
    PROTO_OUT = None  # standalone debugging: fall back to stderr


def send(obj):
    line = json.dumps(obj, separators=(",", ":"))
    if PROTO_OUT:
        PROTO_OUT.write(line + "\n")
        PROTO_OUT.flush()
    else:
        sys.stderr.write(line + "\n")
        sys.stderr.flush()


def emit(req_id, **kw):
    kw["id"] = req_id
    send(kw)


# --- import the real Blender engine ---------------------------------------
import bpy  # noqa: E402
from mathutils import Euler  # noqa: E402

OUTPUT_DIR = os.environ.get("BLENDER_OUTPUT_DIR", os.path.abspath("output"))
os.makedirs(OUTPUT_DIR, exist_ok=True)

# --- color helpers (UI hex is sRGB, Blender works in linear) ---------------


def _srgb_to_linear(c):
    return c / 12.92 if c <= 0.04045 else ((c + 0.055) / 1.055) ** 2.4


def _linear_to_srgb(c):
    c = max(0.0, min(1.0, c))
    return c * 12.92 if c <= 0.0031308 else 1.055 * (c ** (1 / 2.4)) - 0.055


def hex_to_rgba(h, alpha=1.0):
    h = (h or "#cccccc").lstrip("#")
    if len(h) == 3:
        h = "".join(ch * 2 for ch in h)
    r, g, b = (int(h[i:i + 2], 16) / 255.0 for i in (0, 2, 4))
    return [_srgb_to_linear(r), _srgb_to_linear(g), _srgb_to_linear(b), alpha]


def rgba_to_hex(rgba):
    r, g, b = (_linear_to_srgb(float(c)) for c in rgba[:3])
    return "#%02x%02x%02x" % (round(r * 255), round(g * 255), round(b * 255))


def scene():
    return bpy.context.scene


def all_objects():
    return list(scene().objects)


def find_object(name):
    obj = bpy.data.objects.get(name)
    if obj is None or obj.name not in scene().objects:
        raise ValueError(f'Object "{name}" not found')
    return obj


def uniq_name(base, exclude=None):
    name = base
    i = 1
    while True:
        other = bpy.data.objects.get(name)
        if other is None or other == exclude:
            return name
        i += 1
        name = f"{base}.{i:03d}"


def flat_matrix(obj):
    """matrix_world as a column-major 16-float array (three.js compatible)."""
    m = obj.matrix_world
    return [float(m[r][c]) for c in range(4) for r in range(4)]


def degrees(euler):
    return [round(math.degrees(a), 4) for a in euler]


def action_fcurves(obj):
    """Blender 5.0 slotted actions (legacy action.fcurves was removed)."""
    ad = obj.animation_data
    if not ad or not ad.action:
        return []
    act = ad.action
    try:
        cb = act.layers[0].strips[0].channelbag(ad.action_slot)
        return list(cb.fcurves) if cb else []
    except Exception:
        try:
            return list(act.fcurves)
        except Exception:
            return []


def keyframe_count(obj):
    return sum(len(fc.keyframe_points) for fc in action_fcurves(obj))


def mesh_payload(obj, depsgraph):
    """Evaluated mesh (modifiers applied) as triangles for the viewport."""
    if obj.type != "MESH":
        return None
    ev = obj.evaluated_get(depsgraph)
    me = ev.to_mesh()
    try:
        nverts = len(me.vertices)
        if nverts > 150000:
            return {"vertices": [], "triangles": [], "truncated": True, "smooth": True}
        me.calc_loop_triangles()
        verts = [round(float(c), 5) for v in me.vertices for c in v.co]
        tris = [list(t.vertices) for t in me.loop_triangles]
        polys = me.polygons
        smooth = bool(polys[0].use_smooth) if len(polys) else True
        if len(polys) > 1:
            smooth = all(p.use_smooth for p in polys) if len(polys) < 80000 else smooth
        return {"vertices": verts, "triangles": tris, "smooth": smooth, "truncated": False}
    finally:
        ev.to_mesh_clear()


def object_payload(obj, depsgraph, with_mesh=True):
    mat = None
    if obj.type == "MESH" and obj.data.materials:
        m = obj.data.materials[0]
        if m:
            mat = m.name
    payload = {
        "name": obj.name,
        "type": obj.type,
        "location": [round(float(v), 5) for v in obj.location],
        "rotation_deg": degrees(obj.rotation_euler),
        "scale": [round(float(v), 5) for v in obj.scale],
        "visible": bool(obj.visible_get()),
        "material": mat,
        "parent": obj.parent.name if obj.parent else None,
        "modifiers": [{"name": m.name, "type": m.type} for m in obj.modifiers],
        "keyframes": keyframe_count(obj),
        "world_matrix": flat_matrix(obj),
    }
    if with_mesh and obj.type == "MESH":
        payload["mesh"] = mesh_payload(obj, depsgraph)
    return payload


def principled(mat):
    if mat is None or not mat.node_tree:
        return None
    for n in mat.node_tree.nodes:
        if n.type == "BSDF_PRINCIPLED":
            return n
    return None


def material_payload(mat):
    p = principled(mat)
    out = {"name": mat.name, "color": "#b7b9be", "roughness": 0.5, "metallic": 0.0,
           "emissive": "#000000", "emissive_strength": 0.0}
    if p:
        try:
            out["color"] = rgba_to_hex(p.inputs["Base Color"].default_value)
            out["roughness"] = round(float(p.inputs["Roughness"].default_value), 4)
            out["metallic"] = round(float(p.inputs["Metallic"].default_value), 4)
            out["emissive"] = rgba_to_hex(p.inputs["Emission Color"].default_value)
            out["emissive_strength"] = round(float(p.inputs["Emission Strength"].default_value), 4)
        except Exception:
            pass
    return out


def scene_info(with_mesh=True):
    sc = scene()
    depsgraph = bpy.context.evaluated_depsgraph_get()
    objects = [object_payload(o, depsgraph, with_mesh) for o in sc.objects]
    lights, cameras = [], []
    for o in sc.objects:
        if o.type == "LIGHT":
            d = o.data
            lights.append({"name": o.name, "type": d.type, "color": rgba_to_hex(d.color),
                           "energy": round(float(d.energy), 3),
                           "location": [round(float(v), 4) for v in o.location]})
        elif o.type == "CAMERA":
            d = o.data
            cameras.append({"name": o.name, "lens": round(float(d.lens), 2),
                            "location": [round(float(v), 4) for v in o.location],
                            "rotation_deg": degrees(o.rotation_euler)})
    return {
        "engine_version": bpy.app.version_string,
        "frame": sc.frame_current,
        "frame_start": sc.frame_start,
        "frame_end": sc.frame_end,
        "fps": sc.render.fps,
        "engine": sc.render.engine,
        "objects": objects,
        "lights": lights,
        "cameras": cameras,
        "active_camera": sc.camera.name if sc.camera else None,
        "materials": [material_payload(m) for m in bpy.data.materials],
        "selected": [o.name for o in bpy.context.selected_objects],
        "active": bpy.context.view_layer.objects.active.name if bpy.context.view_layer.objects.active else None,
    }


def transforms_at(frame=None):
    """World matrices of all scene objects at the given (or current) frame."""
    sc = scene()
    if frame is not None:
        sc.frame_set(int(frame))
    return {o.name: flat_matrix(o) for o in sc.objects}


# --- commands ---------------------------------------------------------------

PRIMITIVE_OPS = {
    "cube": ("mesh.primitive_cube_add", {}),
    "uv_sphere": ("mesh.primitive_uv_sphere_add", {}),
    "ico_sphere": ("mesh.primitive_ico_sphere_add", {}),
    "cylinder": ("mesh.primitive_cylinder_add", {}),
    "cone": ("mesh.primitive_cone_add", {}),
    "torus": ("mesh.primitive_torus_add", {}),
    "plane": ("mesh.primitive_plane_add", {}),
    "grid": ("mesh.primitive_grid_add", {}),
    "circle": ("mesh.primitive_circle_add", {}),
    "monkey": ("mesh.primitive_monkey_add", {}),
}

MODIFIER_DEFAULT_PARAMS = {
    "SUBSURF": {"levels": 1, "render_levels": 2},
    "BEVEL": {"width": 0.05, "segments": 2},
    "SOLIDIFY": {"thickness": 0.1},
    "ARRAY": {"count": 2},
    "MIRROR": {},
    "WIREIFY": {"thickness": 0.02},
    "SMOOTH": {},
    "TRIANGULATE": {},
    "DECIMATE": {"ratio": 0.5},
    "EDGE_SPLIT": {"split_angle": math.radians(30)},
}


def cmd_ping(args):
    return {"version": bpy.app.version_string, "engine": "bpy", "pid": os.getpid()}


def cmd_add_object(args):
    kind = args.get("type", "cube")
    loc = args.get("location", [0, 0, 0])
    rot = args.get("rotation_deg", [0, 0, 0])
    scale = args.get("scale", [1, 1, 1])
    name = args.get("name")

    if kind == "empty":
        bpy.ops.object.empty_add(type="PLAIN_AXES", location=loc)
    elif kind == "text":
        bpy.ops.object.text_add(location=loc)
        bpy.context.object.data.body = (name or "Text")
    elif kind in PRIMITIVE_OPS:
        op, kwargs = PRIMITIVE_OPS[kind]
        kwargs = dict(kwargs, location=loc)
        getattr(bpy.ops.mesh, op.split(".", 1)[1])(**kwargs)
    else:
        raise ValueError(f"Unknown object type: {kind}")

    obj = bpy.context.object
    if name:
        obj.name = uniq_name(name, exclude=obj)
    obj.rotation_euler = Euler([math.radians(a) for a in rot], "XYZ")
    obj.scale = scale
    if args.get("color"):
        mat_name = f"{obj.name}_mat"
        cmd_material({"action": "create", "name": mat_name, "color": args["color"]})
        cmd_material({"action": "assign", "object_name": obj.name, "material_name": mat_name})
    return {"object": object_payload(obj, bpy.context.evaluated_depsgraph_get())}


def cmd_delete_object(args):
    obj = find_object(args["name"])
    bpy.data.objects.remove(obj, do_unlink=True)
    return {"deleted": args["name"]}


def cmd_duplicate(args):
    obj = find_object(args["name"])
    dup = obj.copy()
    if obj.data is not None:
        dup.data = obj.data.copy()
    dup.name = uniq_name(f"{obj.name}_copy")
    try:
        if obj.animation_data and obj.animation_data.action:
            dup.animation_data.action = obj.animation_data.action.copy()
    except Exception:
        if dup.animation_data:
            dup.animation_data_clear()
    scene().collection.objects.link(dup)
    dup.location.x += 1.0
    return {"object": object_payload(dup, bpy.context.evaluated_depsgraph_get())}


def cmd_transform(args):
    obj = find_object(args["name"])
    if args.get("location") is not None:
        obj.location = args["location"]
    if args.get("rotation_deg") is not None:
        obj.rotation_euler = Euler([math.radians(a) for a in args["rotation_deg"]], "XYZ")
    if args.get("scale") is not None:
        obj.scale = args["scale"]
    return {"object": object_payload(obj, bpy.context.evaluated_depsgraph_get(), with_mesh=False)}


def cmd_rename(args):
    obj = find_object(args["name"])
    new = args["new_name"].strip()
    if not new:
        raise ValueError("New name must not be empty")
    if new != obj.name and bpy.data.objects.get(new) is not None:
        raise ValueError(f'Name "{new}" already exists')
    obj.name = new
    return {"renamed": obj.name}


def cmd_set_visible(args):
    obj = find_object(args["name"])
    vis = bool(args["visible"])
    obj.hide_viewport = not vis
    obj.hide_render = not vis
    return {"name": obj.name, "visible": vis}


def cmd_select(args):
    for o in bpy.context.selected_objects:
        o.select_set(False)
    obj = find_object(args["name"])
    obj.select_set(True)
    bpy.context.view_layer.objects.active = obj
    return {"selected": obj.name}


def cmd_shade(args):
    obj = find_object(args["name"])
    if obj.type != "MESH":
        raise ValueError("Only mesh objects can be shaded")
    smooth = bool(args.get("smooth", True))
    for p in obj.data.polygons:
        p.use_smooth = smooth
    obj.data.update()
    return {"name": obj.name, "smooth": smooth}


def cmd_modifier(args):
    action = args.get("action", "list")
    obj = find_object(args.get("object") or args.get("object_name") or "")
    if action == "list":
        return {"modifiers": [{"name": m.name, "type": m.type} for m in obj.modifiers]}
    if action == "add":
        mtype = args.get("type")
        if not mtype:
            raise ValueError("modifier type is required")
        params = dict(MODIFIER_DEFAULT_PARAMS.get(mtype, {}))
        params.update(args.get("params") or {})
        mod = obj.modifiers.new(name=args.get("name") or mtype.title(), type=mtype)
        for k, v in params.items():
            try:
                setattr(mod, k, v)
            except Exception:
                pass
        return {"added": {"name": mod.name, "type": mod.type}}
    if action == "remove":
        name = args.get("name")
        mod = next((m for m in obj.modifiers if m.name == name), None)
        if mod is None:
            raise ValueError(f'Modifier "{name}" not found')
        obj.modifiers.remove(mod)
        return {"removed": name}
    raise ValueError(f"Unknown modifier action: {action}")


def cmd_material(args):
    action = args.get("action", "list")
    sc = scene()
    if action == "list":
        return {"materials": [material_payload(m) for m in bpy.data.materials]}
    if action == "create":
        name = args.get("name") or "Material"
        if bpy.data.materials.get(name):
            raise ValueError(f'Material "{name}" already exists')
        mat = bpy.data.materials.new(name=name)
        p = principled(mat)
        if p is None:
            raise ValueError("Could not create Principled material")
        if args.get("color"):
            p.inputs["Base Color"].default_value = hex_to_rgba(args["color"])
        if args.get("roughness") is not None:
            p.inputs["Roughness"].default_value = float(args["roughness"])
        if args.get("metallic") is not None:
            p.inputs["Metallic"].default_value = float(args["metallic"])
        return {"material": material_payload(mat)}
    if action == "assign":
        obj = find_object(args["object_name"])
        mat = bpy.data.materials.get(args["material_name"])
        if mat is None:
            raise ValueError(f'Material "{args["material_name"]}" not found')
        if obj.type != "MESH":
            raise ValueError("Only mesh objects accept materials")
        if not obj.data.materials:
            obj.data.materials.append(mat)
        else:
            obj.data.materials[0] = mat
        return {"object": obj.name, "material": mat.name}
    if action == "update":
        mat = bpy.data.materials.get(args.get("name", ""))
        if mat is None:
            raise ValueError(f'Material "{args.get("name")}" not found')
        p = principled(mat)
        if args.get("color"):
            p.inputs["Base Color"].default_value = hex_to_rgba(args["color"])
        if args.get("roughness") is not None:
            p.inputs["Roughness"].default_value = float(args["roughness"])
        if args.get("metallic") is not None:
            p.inputs["Metallic"].default_value = float(args["metallic"])
        if args.get("emissive"):
            p.inputs["Emission Color"].default_value = hex_to_rgba(args["emissive"])
        if args.get("emissive_strength") is not None:
            p.inputs["Emission Strength"].default_value = float(args["emissive_strength"])
        return {"material": material_payload(mat)}
    raise ValueError(f"Unknown material action: {action}")


def cmd_light(args):
    action = args.get("action", "add")
    if action == "add":
        ltype = {"point": "POINT", "directional": "SUN", "sun": "SUN",
                 "spot": "SPOT", "area": "AREA"}.get(args.get("type", "point"), "POINT")
        loc = args.get("location", [4, -4, 6])
        bpy.ops.object.light_add(type=ltype, location=loc)
        obj = bpy.context.object
        if args.get("name"):
            obj.name = uniq_name(args["name"], exclude=obj)
        if args.get("color"):
            obj.data.color = hex_to_rgba(args["color"])[:3]
        if args.get("energy") is not None:
            obj.data.energy = float(args["energy"])
        return {"light": {"name": obj.name, "type": obj.data.type,
                          "color": rgba_to_hex(obj.data.color), "energy": obj.data.energy}}
    if action == "update":
        obj = find_object(args.get("name", ""))
        if obj.type != "LIGHT":
            raise ValueError(f'"{obj.name}" is not a light')
        if args.get("color"):
            obj.data.color = hex_to_rgba(args["color"])[:3]
        if args.get("energy") is not None:
            obj.data.energy = float(args["energy"])
        return {"light": {"name": obj.name, "type": obj.data.type,
                          "color": rgba_to_hex(obj.data.color), "energy": obj.data.energy}}
    raise ValueError(f"Unknown light action: {action}")


def cmd_camera(args):
    action = args.get("action", "add")
    if action == "add":
        loc = args.get("location", [7, -7, 5])
        rot = args.get("rotation_deg", [65, 0, 45])
        bpy.ops.object.camera_add(location=loc)
        obj = bpy.context.object
        if args.get("name"):
            obj.name = uniq_name(args["name"], exclude=obj)
        obj.rotation_euler = Euler([math.radians(a) for a in rot], "XYZ")
        if args.get("lens"):
            obj.data.lens = float(args["lens"])
        scene().camera = obj
        return {"camera": {"name": obj.name, "lens": obj.data.lens}}
    if action == "set_active":
        obj = find_object(args["name"])
        if obj.type != "CAMERA":
            raise ValueError(f'"{obj.name}" is not a camera')
        scene().camera = obj
        return {"active_camera": obj.name}
    if action == "update":
        obj = find_object(args.get("name", ""))
        if obj.type != "CAMERA":
            raise ValueError(f'"{obj.name}" is not a camera')
        if args.get("lens"):
            obj.data.lens = float(args["lens"])
        if args.get("location") is not None:
            obj.location = args["location"]
        if args.get("rotation_deg") is not None:
            obj.rotation_euler = Euler([math.radians(a) for a in args["rotation_deg"]], "XYZ")
        return {"camera": {"name": obj.name, "lens": obj.data.lens}}
    raise ValueError(f"Unknown camera action: {action}")


def cmd_keyframe(args):
    obj = find_object(args["object_name"])
    frame = int(args["frame"])
    channels = args.get("channels") or ["location", "rotation", "scale"]
    inserted = []
    if "location" in channels or "all" in channels:
        obj.keyframe_insert(data_path="location", frame=frame)
        inserted.append("location")
    if "rotation" in channels or "all" in channels:
        obj.keyframe_insert(data_path="rotation_euler", frame=frame)
        inserted.append("rotation")
    if "scale" in channels or "all" in channels:
        obj.keyframe_insert(data_path="scale", frame=frame)
        inserted.append("scale")
    return {"object": obj.name, "frame": frame, "channels": inserted,
            "keyframes": keyframe_count(obj)}


def cmd_clear_keyframes(args):
    obj = find_object(args["name"])
    obj.animation_data_clear()
    return {"object": obj.name, "keyframes": 0}


def cmd_set_frame(args):
    transforms = transforms_at(int(args["frame"]))
    return {"frame": scene().frame_current, "transforms": transforms}


def cmd_evaluate_frames(args):
    sc = scene()
    start = int(args.get("frame_start", sc.frame_start))
    end = int(args.get("frame_end", sc.frame_end))
    step = max(1, int(args.get("step", 1)))
    if end < start:
        start, end = end, start
    frames = list(range(start, end + 1, step))
    if len(frames) > 500:
        frames = frames[:: math.ceil(len(frames) / 500)][:500]
    out = []
    for f in frames:
        sc.frame_set(f)
        out.append({"frame": f, "transforms": transforms_at()})
    sc.frame_set(int(args.get("restore_frame", out[0]["frame"] if out else start)))
    return {"samples": out, "fps": sc.render.fps}


def cmd_render(args):
    sc = scene()
    width = int(args.get("width", 960))
    height = int(args.get("height", 540))
    samples = int(args.get("samples", 32))
    transparent = bool(args.get("transparent", False))
    sc.render.engine = "CYCLES"
    sc.cycles.device = "CPU"
    sc.cycles.samples = max(1, min(samples, 512))
    try:
        sc.cycles.use_denoising = True
    except Exception:
        pass
    sc.render.resolution_x = max(16, min(width, 3840))
    sc.render.resolution_y = max(16, min(height, 2160))
    sc.render.resolution_percentage = 100
    sc.render.film_transparent = transparent
    sc.render.image_settings.file_format = "PNG"
    fname = f"render_{int(time.time() * 1000)}.png"
    path = os.path.join(OUTPUT_DIR, fname)
    sc.render.filepath = path
    t0 = time.time()
    bpy.ops.render.render(write_still=True)
    seconds = round(time.time() - t0, 2)
    _prune_renders(keep=25)
    return {"url": f"/output/{fname}", "seconds": seconds, "width": sc.render.resolution_x,
            "height": sc.render.resolution_y, "samples": sc.cycles.samples,
            "engine": "CYCLES", "device": "CPU"}


def _prune_renders(keep=25):
    try:
        files = sorted(
            (os.path.join(OUTPUT_DIR, f) for f in os.listdir(OUTPUT_DIR)
             if f.startswith("render_") and f.endswith(".png")),
            key=os.path.getmtime)
        for old in files[:-keep]:
            os.remove(old)
    except OSError:
        pass


def cmd_blend(args):
    action = args.get("action", "save")
    path = args.get("path") or os.path.join(OUTPUT_DIR, "scene.blend")
    path = os.path.abspath(path)
    if not path.startswith(os.path.abspath(OUTPUT_DIR)):
        raise ValueError("Blend path must be inside the output directory")
    if action == "save":
        bpy.ops.wm.save_as_mainfile(filepath=path, compress=True)
        return {"saved": path, "url": "/output/" + os.path.basename(path)}
    if action == "load":
        if not os.path.exists(path):
            raise ValueError(f'File "{os.path.basename(path)}" not found')
        bpy.ops.wm.open_mainfile(filepath=path)
        return {"loaded": os.path.basename(path), "scene": scene_info(with_mesh=True)}
    raise ValueError(f"Unknown blend action: {action}")


def cmd_exec(args):
    code = args.get("code", "")
    if not isinstance(code, str) or not code.strip():
        raise ValueError("code must be a non-empty string")
    if len(code) > 100000:
        raise ValueError("code too long")
    buf = io.StringIO()
    old = sys.stdout
    sys.stdout = buf
    try:
        namespace = {"bpy": bpy, "math": math, "__builtins__": __builtins__}
        exec(compile(code, "<blender-exec>", "exec"), namespace)  # noqa: S102
        result = namespace.get("result")
        return {"stdout": buf.getvalue()[-8000:], "result": repr(result) if result is not None else None}
    finally:
        sys.stdout = old


def cmd_scene_info(args):
    return scene_info(with_mesh=bool(args.get("with_mesh", True)))


def cmd_scene_reset(args):
    bpy.ops.wm.read_factory_settings(use_empty=False)
    sc = scene()
    sc.render.engine = "CYCLES"
    return scene_info(with_mesh=True)


DISPATCH = {
    "ping": cmd_ping,
    "scene_info": cmd_scene_info,
    "scene_reset": cmd_scene_reset,
    "add_object": cmd_add_object,
    "delete_object": cmd_delete_object,
    "duplicate": cmd_duplicate,
    "transform": cmd_transform,
    "rename": cmd_rename,
    "set_visible": cmd_set_visible,
    "select": cmd_select,
    "shade": cmd_shade,
    "modifier": cmd_modifier,
    "material": cmd_material,
    "light": cmd_light,
    "camera": cmd_camera,
    "keyframe": cmd_keyframe,
    "clear_keyframes": cmd_clear_keyframes,
    "set_frame": cmd_set_frame,
    "evaluate_frames": cmd_evaluate_frames,
    "render": cmd_render,
    "blend": cmd_blend,
    "exec": cmd_exec,
}


def main():
    # Factory startup = Blender's default scene (Cube, Light, Camera, World).
    bpy.ops.wm.read_factory_settings(use_empty=False)
    sc = scene()
    sc.render.engine = "CYCLES"
    sc.cycles.device = "CPU"
    sc.render.resolution_x = 960
    sc.render.resolution_y = 540
    send({"event": "ready", "version": bpy.app.version_string, "pid": os.getpid()})

    for line in sys.stdin:
        line = line.strip()
        if not line:
            continue
        req_id = None
        try:
            req = json.loads(line)
            req_id = req.get("id")
            cmd = req.get("cmd")
            args = req.get("args") or {}
            handler = DISPATCH.get(cmd)
            if handler is None:
                raise ValueError(f"Unknown command: {cmd}")
            t0 = time.time()
            result = handler(args)
            emit(req_id, ok=True, result=result, ms=round((time.time() - t0) * 1000, 1))
        except SystemExit:
            raise
        except Exception as e:  # noqa: BLE001 — report every failure to the host
            emit(req_id, ok=False, error=f"{type(e).__name__}: {e}",
                 trace=traceback.format_exc()[-3000:])
    send({"event": "exit"})


if __name__ == "__main__":
    main()
