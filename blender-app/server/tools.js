// Blender MCP/REST tool definitions.
// Every tool maps 1:1 to a command handled by the real Blender engine
// (engine.py, running bpy — Blender 5.0.1) — see the dispatch table there.

export const SONNET_MODEL = 'claude-sonnet-4-5-20250929';

const VEC3 = { type: 'array', items: { type: 'number' }, minItems: 3, maxItems: 3 };
const OBJ_TYPES = ['cube', 'uv_sphere', 'ico_sphere', 'cylinder', 'cone', 'torus',
  'plane', 'grid', 'circle', 'monkey', 'text', 'empty'];

export const BLENDER_TOOLS = [
  {
    name: 'scene_info',
    description: 'Get a full snapshot of the Blender scene: objects (with evaluated mesh, modifiers and world transforms), lights, cameras, materials, selection, keyframe counts, frame and fps.',
    inputSchema: { type: 'object', properties: { with_mesh: { type: 'boolean', description: 'Include evaluated mesh geometry for the viewport (default true).' } } },
  },
  {
    name: 'scene_reset',
    description: 'Reset the scene to Blenders default startup scene (Cube, Light, Camera, World).',
    inputSchema: { type: 'object', properties: {} },
  },
  {
    name: 'add_object',
    description: 'Add an object to the scene: mesh primitive, Suzanne monkey, text, or empty.',
    inputSchema: {
      type: 'object',
      properties: {
        type: { type: 'string', enum: OBJ_TYPES },
        name: { type: 'string' },
        location: VEC3,
        rotation_deg: { ...VEC3, description: 'Euler rotation in degrees (XYZ).' },
        scale: VEC3,
        color: { type: 'string', description: 'Optional base color hex, creates and assigns a material.' },
      },
      required: ['type'],
    },
  },
  {
    name: 'delete_object',
    description: 'Delete an object from the scene by name.',
    inputSchema: { type: 'object', properties: { name: { type: 'string' } }, required: ['name'] },
  },
  {
    name: 'duplicate',
    description: 'Duplicate an object (like Shift+D): copies mesh data and animation, offsets +1 on X.',
    inputSchema: { type: 'object', properties: { name: { type: 'string' } }, required: ['name'] },
  },
  {
    name: 'transform',
    description: 'Set location, Euler rotation (degrees) and/or scale of an object.',
    inputSchema: {
      type: 'object',
      properties: { name: { type: 'string' }, location: VEC3, rotation_deg: VEC3, scale: VEC3 },
      required: ['name'],
    },
  },
  {
    name: 'rename',
    description: 'Rename an object (must be unique).',
    inputSchema: { type: 'object', properties: { name: { type: 'string' }, new_name: { type: 'string' } }, required: ['name', 'new_name'] },
  },
  {
    name: 'set_visible',
    description: 'Show or hide an object in the viewport and render.',
    inputSchema: { type: 'object', properties: { name: { type: 'string' }, visible: { type: 'boolean' } }, required: ['name', 'visible'] },
  },
  {
    name: 'select',
    description: 'Select an object and make it the active object.',
    inputSchema: { type: 'object', properties: { name: { type: 'string' } }, required: ['name'] },
  },
  {
    name: 'shade',
    description: 'Set an objects shading to smooth or flat.',
    inputSchema: { type: 'object', properties: { name: { type: 'string' }, smooth: { type: 'boolean' } }, required: ['name'] },
  },
  {
    name: 'modifier',
    description: 'Add, remove or list modifiers on an object (Subdivision Surface, Bevel, Solidify, Array, Mirror, Boolean, etc.).',
    inputSchema: {
      type: 'object',
      properties: {
        action: { type: 'string', enum: ['add', 'remove', 'list'] },
        object: { type: 'string' },
        type: { type: 'string', description: 'Blender modifier type id, e.g. SUBSURF, BEVEL, SOLIDIFY, ARRAY, MIRROR, BOOLEAN, WIREFRAME, DECIMATE.' },
        name: { type: 'string', description: 'Modifier name (for remove).' },
        params: { type: 'object', description: 'Optional modifier properties, e.g. {"levels": 2}.' },
      },
      required: ['action', 'object'],
    },
  },
  {
    name: 'material',
    description: 'Create, assign or update Principled BSDF materials (base color as hex, roughness, metallic, emission).',
    inputSchema: {
      type: 'object',
      properties: {
        action: { type: 'string', enum: ['create', 'assign', 'update', 'list'] },
        name: { type: 'string' },
        object_name: { type: 'string' },
        material_name: { type: 'string' },
        color: { type: 'string' },
        roughness: { type: 'number', minimum: 0, maximum: 1 },
        metallic: { type: 'number', minimum: 0, maximum: 1 },
        emissive: { type: 'string' },
        emissive_strength: { type: 'number', minimum: 0 },
      },
      required: ['action'],
    },
  },
  {
    name: 'light',
    description: 'Add or update a light (point, directional/sun, spot, area) with color and energy in watts.',
    inputSchema: {
      type: 'object',
      properties: {
        action: { type: 'string', enum: ['add', 'update'] },
        type: { type: 'string', enum: ['point', 'directional', 'sun', 'spot', 'area'] },
        name: { type: 'string' },
        color: { type: 'string' },
        energy: { type: 'number' },
        location: VEC3,
      },
    },
  },
  {
    name: 'camera',
    description: 'Add, update or activate a camera (lens in mm, location, rotation degrees).',
    inputSchema: {
      type: 'object',
      properties: {
        action: { type: 'string', enum: ['add', 'set_active', 'update'] },
        name: { type: 'string' },
        location: VEC3,
        rotation_deg: VEC3,
        lens: { type: 'number' },
      },
    },
  },
  {
    name: 'keyframe',
    description: 'Insert keyframes for an object at a frame (location, rotation, scale — default all three). Uses Blenders real animation system with bezier interpolation.',
    inputSchema: {
      type: 'object',
      properties: {
        object_name: { type: 'string' },
        frame: { type: 'number' },
        channels: { type: 'array', items: { type: 'string', enum: ['location', 'rotation', 'scale'] } },
      },
      required: ['object_name', 'frame'],
    },
  },
  {
    name: 'clear_keyframes',
    description: 'Remove all animation (keyframes) from an object.',
    inputSchema: { type: 'object', properties: { name: { type: 'string' } }, required: ['name'] },
  },
  {
    name: 'set_frame',
    description: 'Move the timeline to a frame; Blender evaluates the animation and returns all world transforms.',
    inputSchema: { type: 'object', properties: { frame: { type: 'number' } }, required: ['frame'] },
  },
  {
    name: 'evaluate_frames',
    description: 'Sample the animation: returns world transforms of every object at each frame in a range (for playback previews).',
    inputSchema: {
      type: 'object',
      properties: {
        frame_start: { type: 'number' },
        frame_end: { type: 'number' },
        step: { type: 'number', minimum: 1 },
        restore_frame: { type: 'number' },
      },
    },
  },
  {
    name: 'render',
    description: 'Render the scene with Cycles (CPU, denoised) to a PNG and return its URL.',
    inputSchema: {
      type: 'object',
      properties: {
        width: { type: 'number', minimum: 16, maximum: 3840 },
        height: { type: 'number', minimum: 16, maximum: 2160 },
        samples: { type: 'number', minimum: 1, maximum: 512 },
        transparent: { type: 'boolean' },
      },
    },
  },
  {
    name: 'blend',
    description: 'Save the scene as a .blend file or load one (paths are confined to the output directory).',
    inputSchema: {
      type: 'object',
      properties: {
        action: { type: 'string', enum: ['save', 'load'] },
        path: { type: 'string', description: 'Absolute path inside the output directory; defaults to output/scene.blend.' },
      },
      required: ['action'],
    },
  },
  {
    name: 'exec',
    description: 'Run arbitrary Blender Python against the live scene with full bpy API access (geometry nodes, physics, operators, anything Blender can do). The variable `result` is returned; print() output is captured.',
    inputSchema: { type: 'object', properties: { code: { type: 'string', maxLength: 100000 } }, required: ['code'] },
  },
];

// UI-driven commands (playback preview) are handled by the browser directly.
export const UI_ONLY_TOOLS = new Set(['evaluate_frames']);
