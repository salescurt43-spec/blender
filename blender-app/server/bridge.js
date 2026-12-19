// Manages the persistent Blender engine subprocess (engine.py / bpy).
// Protocol: one JSON command per line on stdin, replies on fd 3.
import { spawn } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

export class BlenderEngine {
  constructor(opts = {}) {
    this.python = opts.python || path.join(ROOT, '.venv', 'bin', 'python');
    this.enginePath = opts.enginePath || path.join(ROOT, 'engine.py');
    this.outputDir = opts.outputDir || path.join(ROOT, 'output');
    this.child = null;
    this.readyPromise = null;
    this.nextId = 1;
    this.pending = new Map();
    this.queue = Promise.resolve();
    this.logs = { stdout: '', stderr: '' };
    this.version = null;
    this.dead = false;
  }

  start() {
    if (this.readyPromise) return this.readyPromise;
    this.readyPromise = new Promise((resolve, reject) => {
      const child = spawn(this.python, [this.enginePath], {
        cwd: ROOT,
        env: {
          ...process.env,
          BLENDER_PROTO_FD: '3',
          BLENDER_OUTPUT_DIR: this.outputDir,
        },
        stdio: ['pipe', 'pipe', 'pipe', 'pipe'],
      });
      this.child = child;
      const proto = child.stdio[3];
      let buf = '';
      let settled = false;
      const timer = setTimeout(() => {
        if (!settled) {
          settled = true;
          reject(new Error('Blender engine did not become ready within 90s'));
        }
      }, 90000);

      proto.setEncoding('utf8');
      proto.on('data', (chunk) => {
        buf += chunk;
        let nl;
        while ((nl = buf.indexOf('\n')) >= 0) {
          const line = buf.slice(0, nl);
          buf = buf.slice(nl + 1);
          if (!line.trim()) continue;
          let msg;
          try {
            msg = JSON.parse(line);
          } catch {
            continue;
          }
          if (msg.event === 'ready') {
            this.version = msg.version;
            if (!settled) {
              settled = true;
              clearTimeout(timer);
              resolve(msg);
            }
          } else if (msg.event === 'exit') {
            this._failAll(new Error('Blender engine exited'));
          } else if (msg.id !== undefined && this.pending.has(msg.id)) {
            const { resolve: res, reject: rej, timer: t } = this.pending.get(msg.id);
            this.pending.delete(msg.id);
            clearTimeout(t);
            if (msg.ok) res(msg);
            else rej(Object.assign(new Error(msg.error || 'Engine command failed'), { trace: msg.trace, cmd: msg.id }));
          }
        }
      });

      const drain = (stream, key) => {
        stream.setEncoding('utf8');
        stream.on('data', (d) => {
          this.logs[key] = (this.logs[key] + d).slice(-20000);
        });
      };
      drain(child.stdout, 'stdout');
      drain(child.stderr, 'stderr');

      child.on('error', (err) => {
        this.dead = true;
        if (!settled) {
          settled = true;
          clearTimeout(timer);
          reject(err);
        }
        this._failAll(err);
      });
      child.on('exit', (code, signal) => {
        this.dead = true;
        this.readyPromise = null;
        const err = new Error(`Blender engine exited (code=${code} signal=${signal})\n${this.logs.stderr.slice(-1500)}`);
        if (!settled) {
          settled = true;
          clearTimeout(timer);
          reject(err);
        }
        this._failAll(err);
      });
    });
    return this.readyPromise;
  }

  _failAll(err) {
    for (const [, p] of this.pending) {
      clearTimeout(p.timer);
      p.reject(err);
    }
    this.pending.clear();
  }

  async call(cmd, args = {}, timeoutMs = 60000) {
    // Serialize all commands: the engine is single-threaded.
    const run = this.queue.then(async () => {
      if (this.dead || !this.child) {
        this.dead = false;
        this.readyPromise = null;
        await this.start();
      } else {
        await this.readyPromise;
      }
      const id = this.nextId++;
      const payload = JSON.stringify({ id, cmd, args }) + '\n';
      return new Promise((resolve, reject) => {
        const t = setTimeout(() => {
          this.pending.delete(id);
          reject(new Error(`Engine command "${cmd}" timed out after ${timeoutMs / 1000}s`));
        }, timeoutMs);
        this.pending.set(id, { resolve, reject, timer: t });
        this.child.stdin.write(payload, (err) => {
          if (err) {
            this.pending.delete(id);
            clearTimeout(t);
            reject(err);
          }
        });
      }).then((msg) => msg.result);
    });
    this.queue = run.catch(() => {});
    return run;
  }
}
