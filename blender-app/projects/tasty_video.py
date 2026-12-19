#!/usr/bin/env python
"""Tasty — a high-quality 3D product shot rendered with Cycles.

Scene: pastel macarons and glossy berries on a ceramic plate, scattered
sprinkles, warm studio lighting, shallow depth of field, slow lazy-susan
rotation with a gentle camera arc. Rendered to H.264 MP4 by Blender's
bundled FFmpeg.

Usage:
  python tasty_video.py --bench              # 3-frame timing test (PNG)
  python tasty_video.py                      # full video -> output/tasty_video.mp4
  python tasty_video.py --frames 96 --res 960x540 --samples 32
"""

import argparse
import math
import os
import random
import sys
import time

import bpy

OUTPUT_DIR = os.environ.get("BLENDER_OUTPUT_DIR", os.path.abspath("output"))
os.makedirs(OUTPUT_DIR, exist_ok=True)


def set_in(node, name, value):
    sock = node.inputs.get(name)
    if sock is not None:
        try:
            sock.default_value = value
        except (TypeError, ValueError):
            pass


def make_material(name, color, roughness=0.5, metallic=0.0, coat=0.0, subsurface=0.0):
    mat = bpy.data.materials.new(name)
    nt = mat.node_tree
    bsdf = next(n for n in nt.nodes if n.type == "BSDF_PRINCIPLED")
    set_in(bsdf, "Base Color", (*color, 1.0))
    set_in(bsdf, "Roughness", roughness)
    set_in(bsdf, "Metallic", metallic)
    set_in(bsdf, "Coat Weight", coat)
    set_in(bsdf, "Coat Roughness", 0.05)
    set_in(bsdf, "Subsurface Weight", subsurface)
    if subsurface > 0:
        set_in(bsdf, "Subsurface Radius", (0.12, 0.05, 0.03))
    return mat


def hex_rgb(h):
    h = h.lstrip("#")
    return tuple(int(h[i:i + 2], 16) / 255.0 for i in (0, 2, 4))


def srgb_to_linear(c):
    return c / 12.92 if c <= 0.04045 else ((c + 0.055) / 1.055) ** 2.4


def lin(h):
    return tuple(srgb_to_linear(c) for c in hex_rgb(h))


def add_sphere(name, location, scale, material, segments=48):
    bpy.ops.mesh.primitive_uv_sphere_add(segments=segments, ring_count=segments // 2,
                                         radius=1.0, location=location)
    obj = bpy.context.object
    obj.name = name
    obj.scale = scale
    obj.data.materials.append(material)
    bpy.ops.object.shade_smooth()
    return obj


def build_macaron(name, location, shell_hex, filling_hex, radius=1.0, rotation_z=0.0):
    """Two domed shells + cream filling."""
    shell = make_material(f"{name}_shell", lin(shell_hex), roughness=0.5)
    filling = make_material(f"{name}_fill", lin(filling_hex), roughness=0.4)
    parts = []
    z = location[2]
    # bottom shell (flattened sphere resting on the surface)
    parts.append(add_sphere(f"{name}_bottom", (location[0], location[1], z + 0.36 * radius),
                            (radius, radius, 0.42 * radius), shell))
    # filling disc straddling the seam
    bpy.ops.mesh.primitive_cylinder_add(vertices=48, radius=0.94 * radius, depth=0.26 * radius,
                                        location=(location[0], location[1], z + 0.76 * radius))
    fill = bpy.context.object
    fill.name = f"{name}_filling"
    fill.data.materials.append(filling)
    bpy.ops.object.shade_auto_smooth()
    parts.append(fill)
    # top shell (domed, slightly larger gap shows the filling)
    parts.append(add_sphere(f"{name}_top", (location[0], location[1], z + 1.04 * radius),
                            (radius, radius, 0.46 * radius), shell))
    for p in parts:
        p.rotation_euler[2] = rotation_z
    return parts


def build_scene():
    random.seed(7)
    bpy.ops.wm.read_factory_settings(use_empty=True)
    sc = bpy.context.scene

    # ---- world ----------------------------------------------------------
    world = bpy.data.worlds.new("World")
    sc.world = world
    world.use_nodes = True
    bg = next(n for n in world.node_tree.nodes if n.type == "BACKGROUND")
    bg.inputs["Color"].default_value = (0.018, 0.014, 0.012, 1.0)
    bg.inputs["Strength"].default_value = 1.0

    # ---- stage (rotates slowly = lazy susan) ----------------------------
    bpy.ops.object.empty_add(type="PLAIN_AXES", location=(0, 0, 0))
    stage = bpy.context.object
    stage.name = "Stage"

    def parent_to_stage(obj):
        obj.parent = stage

    # ground sweep
    ground_mat = make_material("Ground", lin("#cfc6ba"), roughness=0.7)
    bpy.ops.mesh.primitive_plane_add(size=60, location=(0, 0, 0))
    ground = bpy.context.object
    ground.name = "Ground"
    ground.data.materials.append(ground_mat)

    # plate: two stacked cylinders for a rim
    plate_mat = make_material("Plate", lin("#f2efe9"), roughness=0.12, coat=0.6)
    bpy.ops.mesh.primitive_cylinder_add(vertices=96, radius=3.1, depth=0.12, location=(0, 0, 0.06))
    plate = bpy.context.object
    plate.name = "Plate"
    plate.data.materials.append(plate_mat)
    bpy.ops.object.shade_auto_smooth()
    parent_to_stage(plate)
    bpy.ops.mesh.primitive_cylinder_add(vertices=96, radius=3.35, depth=0.06, location=(0, 0, 0.03))
    rim = bpy.context.object
    rim.name = "PlateRim"
    rim.data.materials.append(plate_mat)
    bpy.ops.object.shade_auto_smooth()
    parent_to_stage(rim)

    # ---- macarons --------------------------------------------------------
    macs = []
    macs += build_macaron("MacaronPink", (-0.85, 0.55, 0.12), "#f0a4bd", "#fdf3e6",
                          radius=1.05, rotation_z=0.3)
    macs += build_macaron("MacaronMint", (1.05, -0.35, 0.12), "#a9dfc9", "#fdf3e6",
                          radius=0.95, rotation_z=-0.5)
    # hero macaron: standing on its edge like a wheel (classic product shot)
    hero_parts = build_macaron("MacaronCream", (0.35, 1.45, 0.12), "#f6e7c8", "#e9c9a0",
                               radius=1.1)
    bpy.ops.object.empty_add(type="PLAIN_AXES", location=(0.35, 1.45, 0.12))
    hero = bpy.context.object
    hero.name = "HeroWheel"
    for p in hero_parts:
        p.parent = hero
        p.matrix_parent_inverse = hero.matrix_world.inverted()
    hero.rotation_euler = (math.radians(-86), 0, math.radians(14))
    bpy.context.view_layer.update()
    # settle: drop the wheel until its lowest point touches the plate top (z=0.12)
    from mathutils import Vector
    minz = min((p.matrix_world @ Vector(c)).z for p in hero_parts for c in p.bound_box)
    hero.location.z += 0.12 - minz + 0.005
    bpy.context.view_layer.update()
    macs += hero_parts
    for p in macs:
        parent_to_stage(p)
    parent_to_stage(hero)

    # ---- berries (glossy) ------------------------------------------------
    berry_mat = make_material("Berry", lin("#c0182f"), roughness=0.08, coat=1.0)
    berry_mat2 = make_material("BerryDark", lin("#7a1030"), roughness=0.1, coat=1.0)
    berry_spots = [(2.0, 1.15, 0.3), (2.35, 0.75, 0.3), (1.75, 1.5, 0.3),
                   (-2.0, -0.9, 0.3), (-2.3, -0.5, 0.3), (0.4, -1.9, 0.3),
                   (-0.4, -2.1, 0.3), (2.05, -1.3, 0.3)]
    for i, spot in enumerate(berry_spots):
        r = 0.26 + random.random() * 0.08
        b = add_sphere(f"Berry{i}", spot, (r, r, r),
                       berry_mat if i % 3 else berry_mat2, segments=32)
        b.location.z = 0.12 + r * 0.85
        parent_to_stage(b)

    # ---- sprinkles -------------------------------------------------------
    sprinkle_colors = ["#ffffff", "#ffd94a", "#ff8fb8", "#8fd8c0", "#7fb8ff", "#6b4226"]
    sprinkle_mats = [make_material(f"Sprinkle{i}", lin(c), roughness=0.3, coat=0.4)
                     for i, c in enumerate(sprinkle_colors)]
    for i in range(140):
        ang = random.random() * math.tau
        rad = 1.6 + random.random() * 2.6
        x, y = math.cos(ang) * rad, math.sin(ang) * rad
        if (x * x + y * y) < 3.4 ** 2 and random.random() < 0.55:
            # some sprinkles rest on the plate
            z = 0.16
        else:
            z = 0.035
        bpy.ops.mesh.primitive_cylinder_add(vertices=8, radius=0.028, depth=0.16,
                                            location=(x, y, z))
        s = bpy.context.object
        s.name = f"Sprinkle{i}"
        s.rotation_euler = (math.radians(90 + random.uniform(-14, 14)),
                            0, random.random() * math.tau)
        s.data.materials.append(random.choice(sprinkle_mats))
        bpy.ops.object.shade_auto_smooth()
        parent_to_stage(s)

    # slow lazy-susan rotation of the whole arrangement
    stage.rotation_euler[2] = 0.0
    stage.keyframe_insert(data_path="rotation_euler", index=2, frame=1)
    stage.rotation_euler[2] = math.radians(38)
    stage.keyframe_insert(data_path="rotation_euler", index=2, frame=120)

    # ---- lighting (3-point studio) ---------------------------------------
    def area_light(name, location, rotation, size, energy, color):
        bpy.ops.object.light_add(type="AREA", location=location, rotation=rotation)
        l = bpy.context.object
        l.name = name
        l.data.size = size
        l.data.energy = energy
        l.data.color = color
        return l

    area_light("Key", (-4.5, -3.5, 6.5), (math.radians(38), 0, math.radians(-52)),
               5.0, 750, (1.0, 0.93, 0.82))
    area_light("Fill", (5.5, -2.0, 3.6), (math.radians(62), 0, math.radians(66)),
               4.0, 220, (0.84, 0.9, 1.0))
    area_light("Rim", (1.5, 5.5, 4.8), (math.radians(-48), 0, math.radians(162)),
               3.0, 420, (1.0, 0.88, 0.75))

    # ---- camera: arc orbit + DOF -----------------------------------------
    bpy.ops.object.empty_add(type="PLAIN_AXES", location=(0, 0, 1.05))
    target = bpy.context.object
    target.name = "CamTarget"

    bpy.ops.object.empty_add(type="PLAIN_AXES", location=(0, 0, 0))
    pivot = bpy.context.object
    pivot.name = "CamPivot"

    bpy.ops.object.camera_add(location=(0, -12.5, 4.4))
    cam = bpy.context.object
    cam.name = "Camera"
    cam.data.lens = 58
    cam.data.dof.use_dof = True
    cam.data.dof.focus_object = target
    cam.data.dof.aperture_fstop = 1.7
    cam.parent = pivot
    con = cam.constraints.new("TRACK_TO")
    con.target = target
    con.track_axis = "TRACK_NEGATIVE_Z"
    con.up_axis = "UP_Y"
    sc.camera = cam

    # orbit: pivot rotates, camera also eases upward a touch
    pivot.rotation_euler[2] = math.radians(-24)
    pivot.keyframe_insert(data_path="rotation_euler", index=2, frame=1)
    pivot.rotation_euler[2] = math.radians(30)
    pivot.keyframe_insert(data_path="rotation_euler", index=2, frame=120)
    cam.location.z = 4.7
    cam.keyframe_insert(data_path="location", index=2, frame=1)
    cam.location.z = 3.3
    cam.keyframe_insert(data_path="location", index=2, frame=120)

    # ---- render settings --------------------------------------------------
    sc.render.engine = "CYCLES"
    sc.cycles.device = "CPU"
    sc.cycles.use_adaptive_sampling = True
    sc.cycles.adaptive_threshold = 0.06
    # light transport budget: this is a small studio scene, defaults are wasteful
    sc.cycles.max_bounces = 4
    sc.cycles.diffuse_bounces = 2
    sc.cycles.glossy_bounces = 3
    sc.cycles.transmission_bounces = 4
    sc.cycles.transparent_max_bounces = 4
    sc.cycles.volume_bounces = 0
    sc.cycles.caustics_reflective = False
    sc.cycles.caustics_refractive = False
    try:
        sc.cycles.sample_clamp_indirect = 8.0
    except Exception:
        pass
    try:
        sc.cycles.denoiser = "OPENIMAGEDENOISE"
        sc.cycles.use_denoising = True
        sc.cycles.denoising_quality = "FAST"
        sc.cycles.denoising_prefilter = "FAST"
    except Exception:
        pass
    sc.render.use_persistent_data = True
    sc.render.fps = 24
    sc.frame_start = 1
    sc.frame_end = 120
    try:
        sc.view_settings.look = "AgX - Punchy"
    except Exception:
        pass
    return sc


def render_video(sc, res, samples, out_path):
    w, h = res
    sc.render.resolution_x = w
    sc.render.resolution_y = h
    sc.render.resolution_percentage = 100
    sc.cycles.samples = samples
    # Blender 5.0 gates movie formats behind media_type = VIDEO
    sc.render.image_settings.media_type = "VIDEO"
    sc.render.image_settings.file_format = "FFMPEG"
    sc.render.image_settings.color_mode = "RGB"
    sc.render.ffmpeg.format = "MPEG4"
    sc.render.ffmpeg.codec = "H264"
    sc.render.ffmpeg.constant_rate_factor = "HIGH"
    sc.render.ffmpeg.ffmpeg_preset = "GOOD"
    sc.render.ffmpeg.gopsize = 12
    sc.render.filepath = out_path
    t0 = time.time()
    bpy.ops.render.render(animation=True)
    return time.time() - t0


def render_still(sc, res, samples, frame, out_path):
    w, h = res
    sc.render.resolution_x = w
    sc.render.resolution_y = h
    sc.render.resolution_percentage = 100
    sc.cycles.samples = samples
    sc.frame_set(frame)
    sc.render.image_settings.media_type = "IMAGE"
    sc.render.image_settings.file_format = "PNG"
    sc.render.filepath = out_path
    t0 = time.time()
    bpy.ops.render.render(write_still=True)
    return time.time() - t0


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--bench", action="store_true", help="time 3 frames as PNG")
    ap.add_argument("--frames", type=int, default=96)
    ap.add_argument("--res", default="960x540")
    ap.add_argument("--samples", type=int, default=12)
    ap.add_argument("--out", default=os.path.join(OUTPUT_DIR, "tasty_video.mp4"))
    args = ap.parse_args()
    w, h = (int(x) for x in args.res.lower().split("x"))

    sc = build_scene()
    sc.frame_end = args.frames
    # retime the two 1..120 motion curves to the actual frame count
    if args.frames != 120:
        for obj in (bpy.data.objects.get("Stage"), bpy.data.objects.get("CamPivot"),
                    bpy.data.objects.get("Camera")):
            ad = obj.animation_data if obj else None
            if not ad or not ad.action:
                continue
            try:
                bag = ad.action.layers[0].strips[0].channelbag(ad.action_slot)
                for fc in bag.fcurves:
                    for kp in fc.keyframe_points:
                        if kp.co.x > 1:
                            kp.co.x = args.frames
                            kp.handle_left.x = min(kp.handle_left.x, args.frames)
                            kp.handle_right.x = min(kp.handle_right.x, args.frames)
                    fc.update()
            except Exception:
                pass
    print(f"SCENE_READY objects={len(bpy.data.objects)} frames={args.frames} "
          f"res={w}x{h} samples={args.samples}", flush=True)

    if args.bench:
        for f in (args.frames // 2, args.frames // 2 + 1, args.frames // 2 + 2):
            secs = render_still(sc, (w, h), args.samples, f, f"/tmp/bench_{f}.png")
            print(f"BENCH frame={f} seconds={secs:.2f}", flush=True)
        print("BENCH_DONE", flush=True)
        return

    # poster still first (mid-frame, full quality)
    poster = os.path.join(OUTPUT_DIR, "tasty_poster.png")
    secs = render_still(sc, (w, h), args.samples, args.frames // 2, poster)
    print(f"POSTER_DONE seconds={secs:.2f} path={poster}", flush=True)

    total = render_video(sc, (w, h), args.samples, os.path.abspath(args.out))
    size = os.path.getsize(args.out) if os.path.exists(args.out) else 0
    print(f"VIDEO_DONE seconds={total:.1f} bytes={size} path={args.out}", flush=True)


if __name__ == "__main__":
    main()
