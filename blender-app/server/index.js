import express from 'express';
import Ajv from 'ajv';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { BLENDER_TOOLS, SONNET_MODEL } from './tools.js';
import { BlenderEngine } from './bridge.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const DIST = path.join(ROOT, 'dist');
const OUTPUT = path.join(ROOT, 'output');
fs.mkdirSync(OUTPUT, { recursive: true });

const app = express();
const ajv = new Ajv({ allErrors: true, strict: false });
const validators = new Map(BLENDER_TOOLS.map((t) => [t.name, ajv.compile(t.inputSchema)]));

const engine = new BlenderEngine({ outputDir: OUTPUT });

function validate(name, args) {
  const v = validators.get(name);
  if (!v) throw new Error(`Unknown tool: ${name}`);
  if (!v(args)) {
    const detail = ajv.errorsText(v.errors, { separator: ', ' });
    throw new Error(`Invalid arguments for ${name}: ${detail}`);
  }
}

async function execute(name, args = {}) {
  validate(name, args);
  return engine.call(name, args, name === 'render' ? 300000 : 60000);
}

app.use(express.json({ limit: '256kb' }));
// Same-origin guard for state-changing/reading API routes (no auth by design —
// this is a single-user local demo; see README before exposing it).
app.use('/api', (req, res, next) => {
  const origin = req.get('origin');
  if (origin) {
    try {
      if (new URL(origin).host !== req.get('host')) {
        return res.status(403).json({ error: 'Cross-origin requests are not allowed' });
      }
    } catch {
      return res.status(403).json({ error: 'Invalid origin' });
    }
  }
  next();
});

app.get('/api/status', async (req, res) => {
  res.json({
    engine: { alive: !engine.dead, version: engine.version, name: 'Blender (bpy)' },
    sonnet: {
      configured: !!process.env.ANTHROPIC_API_KEY,
      model: SONNET_MODEL,
      note: process.env.ANTHROPIC_API_KEY
        ? 'API key present — connectivity to api.anthropic.com is verified per request'
        : 'Set ANTHROPIC_API_KEY on the server to enable the Sonnet assistant',
    },
    renderer: { engine: 'CYCLES', device: 'CPU' },
  });
});

app.get('/api/scene', async (req, res) => {
  try {
    const withMesh = req.query.mesh !== '0';
    res.json(await engine.call('scene_info', { with_mesh: withMesh }, 60000));
  } catch (e) {
    res.status(500).json({ error: e.message });
  }
});

app.get('/api/tools', (req, res) => res.json(BLENDER_TOOLS));

app.post('/api/tool', async (req, res) => {
  try {
    const { name, arguments: args } = req.body || {};
    res.json(await execute(name, args || {}));
  } catch (e) {
    res.status(400).json({ error: e.message, trace: e.trace });
  }
});

app.get('/api/blend/download', async (req, res) => {
  try {
    const pathName = path.join(OUTPUT, 'scene.blend');
    await execute('blend', { action: 'save', path: pathName });
    res.download(pathName, 'scene.blend');
  } catch (e) {
    res.status(500).json({ error: e.message });
  }
});

app.post('/api/blend/upload', express.raw({ type: '*/*', limit: '512mb' }), async (req, res) => {
  try {
    if (!Buffer.isBuffer(req.body) || req.body.length === 0) {
      return res.status(400).json({ error: 'Empty upload — send a .blend file body' });
    }
    if (req.body.length > 512 * 1024 * 1024) {
      return res.status(413).json({ error: 'File too large (max 512 MB)' });
    }
    const uploaded = path.join(OUTPUT, `uploaded-${Date.now()}.blend`);
    fs.writeFileSync(uploaded, req.body);
    const result = await execute('blend', { action: 'load', path: uploaded });
    res.json(result);
  } catch (e) {
    res.status(400).json({ error: e.message });
  }
});

app.post('/api/chat', async (req, res) => {
  const apiKey = process.env.ANTHROPIC_API_KEY;
  if (!apiKey) {
    return res.status(503).json({
      error: 'Sonnet is not configured on this server. Set ANTHROPIC_API_KEY in the server environment (never in the browser) and restart.',
    });
  }
  const message = req.body?.message;
  if (typeof message !== 'string' || !message.trim() || message.length > 4000) {
    return res.status(400).json({ error: 'Enter a message of up to 4000 characters.' });
  }

  try {
    let snapshot = '';
    try {
      const info = await engine.call('scene_info', { with_mesh: false }, 30000);
      snapshot = JSON.stringify(info).slice(0, 6000);
    } catch {
      snapshot = '(scene unavailable)';
    }
    const system = [
      `You are the assistant inside a web-based Blender session powered by the real Blender engine (bpy ${engine.version || ''}).`,
      'Tools modify the actual live scene; `render` runs Cycles on CPU; `exec` runs arbitrary Blender Python with full bpy access.',
      'Prefer calling tools over describing what you would do. Keep replies short and concrete. The viewport is a three.js preview — final pixel truth comes from Cycles renders.',
      `Current scene snapshot: ${snapshot}`,
    ].join('\n');
    const tools = BLENDER_TOOLS.map((t) => ({ name: t.name, description: t.description, input_schema: t.inputSchema }));
    const messages = [{ role: 'user', content: message }];

    for (let i = 0; i < 6; i++) {
      const response = await fetch('https://api.anthropic.com/v1/messages', {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          'x-api-key': apiKey,
          'anthropic-version': '2023-06-01',
        },
        body: JSON.stringify({
          model: SONNET_MODEL, // Sonnet only — hard-coded, never client-selectable
          max_tokens: 2048,
          system,
          tools,
          messages,
        }),
        signal: AbortSignal.timeout(120000),
      });
      const data = await response.json();
      if (!response.ok) {
        throw new Error(data.error?.message || `Anthropic API error ${response.status}`);
      }
      const text = data.content.filter((c) => c.type === 'text').map((c) => c.text).join('\n');
      const calls = data.content.filter((c) => c.type === 'tool_use');
      if (!calls.length) {
        return res.json({ reply: text || '(no reply)', model: SONNET_MODEL });
      }
      messages.push({ role: 'assistant', content: data.content });
      messages.push({
        role: 'user',
        content: await Promise.all(calls.map(async (c) => {
          try {
            const result = await execute(c.name, c.input || {});
            return { type: 'tool_result', tool_use_id: c.id, content: JSON.stringify(result).slice(0, 20000) };
          } catch (e) {
            return { type: 'tool_result', tool_use_id: c.id, content: e.message, is_error: true };
          }
        })),
      });
    }
    res.status(502).json({ error: 'Sonnet exceeded the 6-iteration tool loop limit.' });
  } catch (e) {
    res.status(502).json({ error: `Sonnet unavailable: ${e.message}` });
  }
});

// Static: built UI + rendered files (.blend downloads, Cycles PNGs)
app.use('/output', express.static(OUTPUT));
app.use(express.static(DIST));

const port = Number(process.env.PORT || 3000);
engine
  .start()
  .then(() => {
    app.listen(port, '0.0.0.0', () => {
      console.log(`Blender web session ready — engine ${engine.version}, listening on :${port}`);
    });
  })
  .catch((err) => {
    console.error('Failed to start Blender engine:', err.message);
    process.exit(1);
  });
