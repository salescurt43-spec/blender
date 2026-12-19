// Integration tests: drive the real Blender engine (engine.py / bpy) over its
// fd-3 protocol and verify scene ops, animation, .blend I/O and a Cycles render.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import Ajv from 'ajv';
import { BLENDER_TOOLS, SONNET_MODEL } from '../server/tools.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const PY = path.join(ROOT, '.venv', 'bin', 'python');
const OUTPUT = path.join(ROOT, 'output');

let child;
let protoBuf = '';
const pending = new Map();
let nextId = 1;

function engineCall(cmd, args = {}, timeoutMs = 60000) {
  const id = nextId++;
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      pending.delete(id);
      reject(new Error(`timeout: ${cmd}`));
    }, timeoutMs);
    pending.set(id, { resolve, reject, timer });
    child.stdin.write(JSON.stringify({ id, cmd, args }) + '\n');
  });
}

before(async () => {
  child = spawn(PY, [path.join(ROOT, 'engine.py')], {
    cwd: ROOT,
    env: { ...process.env, BLENDER_PROTO_FD: '3', BLENDER_OUTPUT_DIR: OUTPUT },
    stdio: ['pipe', 'pipe', 'pipe', 'pipe'],
  });
  child.on('exit', (code) => {
    for (const [, p] of pending) {
      clearTimeout(p.timer);
      p.reject(new Error(`engine exited (${code})`));
    }
    pending.clear();
  });
  child.stdout.on('data', () => {});
  child.stderr.on('data', () => {});
  const proto = child.stdio[3];
  proto.setEncoding('utf8');
  await new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error('engine ready timeout')), 90000);
    proto.on('data', (chunk) => {
      protoBuf += chunk;
      let nl;
      while ((nl = protoBuf.indexOf('\n')) >= 0) {
        const line = protoBuf.slice(0, nl);
        protoBuf = protoBuf.slice(nl + 1);
        if (!line.trim()) continue;
        let msg;
        try { msg = JSON.parse(line); } catch { continue; }
        if (msg.event === 'ready') {
          clearTimeout(timer);
          resolve();
        } else if (msg.id !== undefined && pending.has(msg.id)) {
          const { resolve: res, reject: rej, timer: t } = pending.get(msg.id);
          pending.delete(msg.id);
          clearTimeout(t);
          if (msg.ok) res(msg.result);
          else rej(new Error(msg.error));
        }
      }
    });
    child.stderr.on('data', () => {});
  });
});

after(() => {
  child?.stdin.end();
  child?.kill('SIGKILL');
});

test('tool schemas validate arguments', () => {
  const ajv = new Ajv({ allErrors: true, strict: false });
  const transform = BLENDER_TOOLS.find((t) => t.name === 'transform');
  const validate = ajv.compile(transform.inputSchema);
  assert.equal(validate({ name: 'Cube', location: [1, 2, 3] }), true);
  assert.equal(validate({ location: [1, 2, 3] }), false, 'missing required name must fail');
  assert.equal(validate({ name: 'Cube', location: [1] }), false, 'wrong vec length must fail');
  assert.ok(SONNET_MODEL.includes('sonnet'), 'assistant model must be a Sonnet model');
});

test('factory scene + add primitive with evaluated mesh', async () => {
  const ping = await engineCall('ping');
  assert.match(ping.version, /^5\./);
  const info = await engineCall('scene_info', { with_mesh: false });
  const names = info.objects.map((o) => o.name);
  assert.ok(names.includes('Cube') && names.includes('Light') && names.includes('Camera'));
  assert.equal(info.fps, 24);

  const add = await engineCall('add_object', { type: 'monkey', name: 'Suzanne', location: [2, 0, 1] });
  assert.equal(add.object.name, 'Suzanne');
  assert.ok(add.object.mesh.triangles.length > 500, 'Suzanne must produce real geometry');
  assert.equal(add.object.mesh.truncated, false);
});

test('transform, keyframes and animation evaluation', async () => {
  await engineCall('keyframe', { object_name: 'Suzanne', frame: 1 });
  await engineCall('transform', { name: 'Suzanne', location: [2, 0, 4] });
  await engineCall('keyframe', { object_name: 'Suzanne', frame: 50 });

  const at50 = await engineCall('set_frame', { frame: 50 });
  assert.equal(at50.frame, 50);
  assert.ok(Math.abs(at50.transforms.Suzanne[14] - 4) < 1e-4, 'z translation at frame 50 ≈ 4');

  const at1 = await engineCall('set_frame', { frame: 1 });
  assert.ok(Math.abs(at1.transforms.Suzanne[14] - 1) < 1e-4, 'z at frame 1 ≈ 1');

  const evald = await engineCall('evaluate_frames', { frame_start: 1, frame_end: 50, step: 25 });
  assert.deepEqual(evald.samples.map((s) => s.frame), [1, 26]);
  const midZ = evald.samples[1].transforms.Suzanne[14];
  assert.ok(midZ > 1.2 && midZ < 3.8, `bezier interpolation in between (got ${midZ})`);
});

test('modifier, material, light, visibility', async () => {
  await engineCall('modifier', { action: 'add', object: 'Suzanne', type: 'SUBSURF' });
  const info = await engineCall('scene_info', { with_mesh: false });
  const suz = info.objects.find((o) => o.name === 'Suzanne');
  assert.equal(suz.modifiers[0].type, 'SUBSURF');

  await engineCall('material', { action: 'create', name: 'Red', color: '#cc3322', roughness: 0.3 });
  await engineCall('material', { action: 'assign', object_name: 'Suzanne', material_name: 'Red' });
  await engineCall('light', { action: 'add', type: 'sun', name: 'Sun', energy: 3 });
  await engineCall('set_visible', { name: 'Suzanne', visible: false });
  const info2 = await engineCall('scene_info', { with_mesh: false });
  assert.equal(info2.objects.find((o) => o.name === 'Suzanne').visible, false);
  await engineCall('set_visible', { name: 'Suzanne', visible: true });
});

test('Cycles render produces a PNG', async () => {
  const r = await engineCall('render', { width: 320, height: 240, samples: 8 }, 300000);
  assert.equal(r.engine, 'CYCLES');
  const file = path.join(OUTPUT, path.basename(new URL(r.url, 'http://x').pathname));
  assert.ok(fs.existsSync(file), 'render file must exist');
  assert.ok(fs.statSync(file).size > 2000, 'PNG must be non-trivial');
});

test('.blend save and reload round-trip', async () => {
  const blendPath = path.join(OUTPUT, 'test-scene.blend');
  await engineCall('blend', { action: 'save', path: blendPath });
  assert.ok(fs.statSync(blendPath).size > 1000);

  await engineCall('add_object', { type: 'cube', name: 'TempBox' });
  const after = await engineCall('scene_info', { with_mesh: false });
  assert.ok(after.objects.some((o) => o.name === 'TempBox'));

  const loaded = await engineCall('blend', { action: 'load', path: blendPath });
  assert.ok(!loaded.scene.objects.some((o) => o.name === 'TempBox'), 'reload restores saved state');
  assert.ok(loaded.scene.objects.some((o) => o.name === 'Suzanne'));
});

test('exec exposes full bpy API', async () => {
  const r = await engineCall('exec', { code: 'result = bpy.app.version_string + "/" + str(len(bpy.data.objects))' });
  assert.match(r.result, /^'?5\.\d+\.\d+\/\d+'?$/); // exec returns repr(result)
});
