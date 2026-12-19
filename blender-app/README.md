# Blender web session — real engine + Claude MCP (Sonnet)

A full-stack web session that drives the **real Blender engine** (`bpy` 5.0.1 — the
official compiled build of this repository's codebase) from a browser UI, with a
**Claude MCP connector locked to Sonnet models only**. It lives inside the Blender
source tree as an independent app (`blender-app/`) and does not modify Blender's
own sources.

```
browser (three.js viewport + timeline + properties + assistant)
   │  REST  /api/scene /api/tool /api/chat /api/blend/* /output/*
   ▼
server (Node/Express) ── ajv-validates every tool call
   │  JSON protocol (stdin / fd 3)
   ▼
engine.py  ← persistent subprocess running bpy (Blender 5.0.1, Cycles CPU)
   ▲
mcp-server (stdio MCP) ── same tool set for Claude Desktop / Claude Code / any MCP host
```

## What actually works

- **Real scene graph** — factory startup scene (Cube, Light, Camera, World), the
  full bpy object/material/light/camera API, evaluated meshes (modifiers applied)
  streamed to the viewport as real triangles (Suzanne, text, subdivided surfaces…)
- **Real animation** — keyframes go into Blender's action/fcurve system with
  bezier interpolation; the timeline scrubs through `scene.frame_set`, and
  playback samples real evaluated transforms
- **Real rendering** — `render` runs **Cycles (CPU, denoised)** and serves the PNG;
  the Rendered shading tab shows it
- **Real .blend I/O** — save/download and open/upload `.blend` files round-trip
  through Blender's own file code
- **Full API escape hatch** — the `exec` tool runs arbitrary Blender Python
  (geometry nodes, physics, bmesh, operators: anything bpy can do)
- **Claude Sonnet only** — `/api/chat` hard-codes
  `claude-sonnet-4-5-20250929`; the model is never client-selectable
- **MCP connector** — `mcp-server/` exposes the identical tool set over stdio MCP

## Honest limitations

- **This is not the native Blender desktop window.** The sandbox has no display
  server (and apt/network access is restricted), so Blender's GUI cannot open
  here. The three.js viewport previews the scene; Cycles renders are the pixel
  truth. Everything scriptable in Blender works through the tools/`exec`.
- **Compiling the C++ tree in place is not possible here**: the prebuilt
  dependency bundle `lib/linux_x64` is fetched from `projects.blender.org`
  (unreachable from this sandbox), and building all dependencies from source
  needs far more than this host has (2 CPUs, 3.8 GB RAM). `bpy` from PyPI is
  Blender Foundation's official build of this same project — full headless
  feature parity.
- **GUI-only libraries are link-stubbed.** The host ships no X11/GL stack, so
  `stubs/` provides link stubs for `libXrender`, `libXfixes`, `libXi`,
  `libxkbcommon`, `libSM`, `libICE`, `libGL`. They are never called by headless
  Cycles rendering; `setup.sh` reinstalls them automatically.
- No undo history, no user accounts, no persistence between server restarts
  (except .blend files you save). Scenes are **shared** across anyone who can
  reach the port.

## Run

```sh
cd blender-app
./setup.sh          # venv + bpy + link stubs + npm install + UI build
npm start           # http://localhost:3000
```

Requires Node 20+, Python 3.11, gcc. `setup.sh` is idempotent.

### Sonnet (optional)

```sh
ANTHROPIC_API_KEY=sk-ant-… npm start
```

The key stays server-side; the browser never sees it. Without it, the UI loads
and reports "Sonnet needs ANTHROPIC_API_KEY". Requests go directly from this
server to `api.anthropic.com` with the scene tools attached; each prompt gets a
live scene snapshot so Sonnet grounds its edits in the actual scene.

### MCP connector

Start the web server first, then point any MCP host at the stdio bridge:

```json
{
  "mcpServers": {
    "blender": {
      "command": "node",
      "args": ["/absolute/path/to/blender-app/mcp-server/index.js"]
    }
  }
}
```

`SCENE_API` (env) can retarget the bridge at another trusted instance.
Note: the bridge exposes tools only — which model an external MCP host uses is
that host's choice; the **in-app assistant** is the part locked to Sonnet.

## Security

Single-user local demo: no authentication. State-changing routes carry a
same-origin check, but anyone with network access to the port shares the scene,
can run `exec` (arbitrary Python), and can spend your API key via chat. Do not
expose it publicly or use it for private work without putting it behind auth.

## Tests

```sh
npm test   # tool schema validation + full engine integration
           # (factory scene, mesh eval, keyframe interpolation, Cycles render,
           #  .blend round-trip, exec)
```
