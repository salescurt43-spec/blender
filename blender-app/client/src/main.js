import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import './style.css';

/* ---------------------------------------------------------------- UI ---- */
const app = document.querySelector('#app');
app.innerHTML = `
<header>
  <div class="brand"><span class="logo">◉</span> BLENDER <span class="slash">/</span> <span class="muted">WEB SESSION</span></div>
  <nav class="header-center" id="shadingTabs" title="Viewport shading mode">
    <span data-mode="solid">Solid</span>
    <span data-mode="material" class="active-tab">Material</span>
    <span data-mode="rendered">Rendered</span>
  </nav>
  <div class="header-right"><a class="video-link" href="/video.html" target="_blank" rel="noopener" title="Watch & download the rendered video">🎬 Video</a><span class="status-dot"></span><span id="engineStatus">starting engine…</span><span class="avatar">S</span></div>
</header>
<div class="layout">
  <aside class="rail">
    <button title="Select" class="rail-active">↖</button>
    <button title="Add cube" data-add="cube">◇</button>
    <button title="Add UV sphere" data-add="uv_sphere">◉</button>
    <button title="Add Suzanne" data-add="monkey">☄</button>
    <button title="Add light" data-add-light="point">☀</button>
    <div class="rail-spacer"></div><span class="rail-label">3D</span>
  </aside>
  <main>
    <div class="viewport-top">
      <div><button id="projToggle" class="proj" title="Toggle perspective / orthographic">PERSP</button><span class="separator">/</span><span>Scene</span><span class="separator">/</span><span id="shadingLabel" class="view-label">MATERIAL</span></div>
      <div class="viewport-actions">
        <button id="resetView" title="Frame all">⌾ Reset</button>
        <button id="snapshot" title="Save viewport image">↓ Snapshot</button>
        <button id="saveBlend" title="Download .blend">⬇ .blend</button>
        <button id="loadBlend" title="Open .blend">⬆ Open</button>
        <button id="renderBtn" class="primary" title="Render with Cycles">⚡ Render</button>
      </div>
    </div>
    <div id="viewport">
      <div class="viewport-hint"><b>YOUR SPACE TO CREATE</b><span>Left-drag orbit · right-drag pan · scroll zoom · click to select</span></div>
      <div class="axis"><span class="z">Z</span><span class="y">Y</span><span class="x">X</span></div>
      <div id="renderOverlay" class="render-overlay hidden">
        <div class="render-bar"><span id="renderInfo">Cycles · CPU</span>
          <span><a id="renderDl" download>⤓ PNG</a><button id="renderClose">✕</button></span></div>
        <img id="renderImg" alt="Cycles render">
      </div>
      <div id="spinner" class="spinner hidden"><div class="spin"></div><span id="spinText">Rendering with Cycles…</span></div>
      <div id="toast" class="toast hidden"></div>
    </div>
    <div class="timeline">
      <div class="timeline-head">
        <div><span class="section-icon">▥</span> TIMELINE <span class="subtle">/ FRAME <span id="frameLabel">1</span></span></div>
        <div class="timeline-actions">
          <button id="playBtn" title="Play / stop">▶</button>
          <button id="prev" title="Previous frame">|◀</button>
          <span class="framebox"><input type="number" id="frame" min="1" max="100000" value="1"><span id="frameEnd">/ 250</span></span>
          <button id="next" title="Next frame">▶|</button>
          <button id="keyframe" title="Insert keyframe on selected object">＋ Keyframe</button>
        </div>
      </div>
      <div class="ticks" id="ticks"></div>
      <div class="timeline-track"><span class="playhead" id="playhead"></span><span id="keyNote">Select an object to key it</span></div>
    </div>
    <div class="bottom-bar"><span><i></i> <b id="barEngine">BLENDER ENGINE</b></span><span id="barRight">unauthenticated local demo · see README</span></div>
  </main>
  <aside class="sidebar">
    <section class="side-section">
      <div class="section-heading"><div><span class="section-icon">▦</span> SCENE COLLECTION</div><span id="objectCount" class="count">0</span></div>
      <div class="collection-title"><span>⌄ &nbsp; ▣</span> &nbsp; Collection <span class="subtle">·</span></div>
      <div id="objects" class="objects"></div>
      <div class="add-row">
        <select id="primitive">
          <option value="cube">Cube</option><option value="uv_sphere">UV Sphere</option>
          <option value="ico_sphere">Ico Sphere</option><option value="cylinder">Cylinder</option>
          <option value="cone">Cone</option><option value="torus">Torus</option>
          <option value="plane">Plane</option><option value="grid">Grid</option>
          <option value="circle">Circle</option><option value="monkey">Suzanne</option>
          <option value="text">Text</option><option value="empty">Empty</option>
        </select>
        <button id="add">＋ Add object</button>
      </div>
    </section>
    <section class="side-section properties">
      <div class="section-heading"><div><span class="section-icon">◈</span> OBJECT PROPERTIES</div><span class="subtle">•••</span></div>
      <div id="properties"></div>
    </section>
    <section class="assistant">
      <div class="assistant-title"><div class="sparkle">✳</div><div><strong>Claude Assistant</strong><small id="aiModel">SONNET · SCENE TOOLS</small></div><span class="beta">BETA</span></div>
      <div id="chatlog"><p class="chat-intro">Your creative copilot</p><p>Ask Sonnet to build in the real Blender scene — it has every scene tool plus arbitrary <code>bpy</code> code.</p><div class="suggestion">✦ &nbsp; “Add Suzanne with a red glass material”</div></div>
      <form id="chatForm"><input id="message" placeholder="Ask Sonnet to build something…" autocomplete="off"><button title="Send">↑</button></form>
      <div class="assistant-foot" id="aiStatus">checking Sonnet configuration…</div>
    </section>
  </aside>
</div>
<input type="file" id="fileInput" accept=".blend" hidden>
`;

const $ = (s) => document.querySelector(s);
const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

/* ----------------------------------------------------------- three.js --- */
const viewport = $('#viewport');
const renderer = new THREE.WebGLRenderer({ antialias: true, preserveDrawingBuffer: true });
renderer.setPixelRatio(Math.min(devicePixelRatio, 2));
renderer.setClearColor(0x1b1c20);
renderer.outputColorSpace = THREE.SRGBColorSpace;
viewport.prepend(renderer.domElement);

const scene = new THREE.Scene();
const world = new THREE.Group();
scene.add(world);

let perspective = true;
let cam3d = new THREE.PerspectiveCamera(45, 1, 0.1, 2000);
cam3d.up.set(0, 0, 1);
cam3d.position.set(8, -10, 7);

const controls = new OrbitControls(cam3d, renderer.domElement);
controls.target.set(0, 0, 1);
controls.enableDamping = true;
controls.update();

scene.add(new THREE.HemisphereLight(0xdfe4ee, 0x3a3d46, 0.7));
const grid = new THREE.GridHelper(40, 40, 0x50525a, 0x303238);
grid.rotation.x = Math.PI / 2;
scene.add(grid);
const mkAxis = (a, b, c) => {
  const g = new THREE.BufferGeometry().setFromPoints([a, b]);
  return new THREE.Line(g, new THREE.LineBasicMaterial({ color: c }));
};
scene.add(mkAxis(new THREE.Vector3(-20, 0, 0.002), new THREE.Vector3(20, 0, 0.002), 0x8a4a46));
scene.add(mkAxis(new THREE.Vector3(0, -20, 0.003), new THREE.Vector3(0, 20, 0.003), 0x4a7a55));

/* --------------------------------------------------------------- state -- */
const state = {
  data: null,
  selected: null,
  shading: 'material',
  playing: false,
  playCache: null,
  playIdx: 0,
  playStart: 0,
  lastRender: null,
  busy: false,
  lastPanelSel: undefined,
};
const holders = new Map(); // object name -> THREE.Group

/* -------------------------------------------------------------- API ----- */
async function api(url, opts) {
  const r = await fetch(url, opts);
  let result;
  try { result = await r.json(); } catch { result = {}; }
  if (!r.ok) throw new Error(result.error || `Request failed (${r.status})`);
  return result;
}
async function tool(name, args = {}) {
  return api('/api/tool', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ name, arguments: args }),
  });
}
function toast(msg, ms = 3200) {
  const t = $('#toast');
  t.textContent = msg;
  t.classList.remove('hidden');
  clearTimeout(t._h);
  t._h = setTimeout(() => t.classList.add('hidden'), ms);
}
function busy(on) {
  state.busy = on;
  document.body.classList.toggle('busy', on);
}

/* --------------------------------------------------- three.js sync ------ */
function buildGeometry(mesh) {
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.BufferAttribute(new Float32Array(mesh.vertices), 3));
  const idx = new Uint32Array(mesh.triangles.length * 3);
  for (let i = 0; i < mesh.triangles.length; i++) {
    idx[i * 3] = mesh.triangles[i][0];
    idx[i * 3 + 1] = mesh.triangles[i][1];
    idx[i * 3 + 2] = mesh.triangles[i][2];
  }
  g.setIndex(new THREE.BufferAttribute(idx, 1));
  g.computeVertexNormals();
  return g;
}

function matFor(obj, material) {
  const solid = state.shading === 'solid';
  const color = solid ? '#b8bac0' : (material?.color || '#b8bac0');
  const emissive = !solid && material ? material.emissive : '#000000';
  const strength = !solid && material ? material.emissive_strength : 0;
  return new THREE.MeshStandardMaterial({
    color,
    roughness: solid ? 0.85 : (material?.roughness ?? 0.5),
    metalness: solid ? 0 : (material?.metallic ?? 0),
    emissive: emissive || '#000000',
    emissiveIntensity: strength > 0 ? Math.min(strength, 4) : 0,
    flatShading: obj.mesh ? !obj.mesh.smooth : false,
    side: THREE.DoubleSide,
  });
}

function makeHolder(obj) {
  const holder = new THREE.Group();
  holder.userData.name = obj.name;
  holder.userData.type = obj.type;
  if (obj.type === 'MESH') {
    const mesh = new THREE.Mesh(new THREE.BufferGeometry(), new THREE.MeshStandardMaterial());
    mesh.userData.pick = obj.name;
    holder.add(mesh);
    holder.userData.mesh = mesh;
  } else if (obj.type === 'LIGHT') {
    const marker = new THREE.Mesh(
      new THREE.SphereGeometry(0.16, 16, 12),
      new THREE.MeshBasicMaterial({ color: 0xffd27f }),
    );
    marker.userData.pick = obj.name;
    holder.add(marker);
    holder.userData.marker = marker;
    let light;
    const info = state.data?.lights?.find((l) => l.name === obj.name);
    const type = info?.type || 'POINT';
    if (type === 'SUN') {
      light = new THREE.DirectionalLight(0xffffff, 2.5);
      const target = new THREE.Object3D();
      target.userData.pick = obj.name;
      world.add(target);
      light.target = target;
      holder.userData.lightTarget = target;
    } else if (type === 'SPOT') {
      light = new THREE.SpotLight(0xffffff, 40, 0, Math.PI / 5, 0.4);
      const target = new THREE.Object3D();
      target.userData.pick = obj.name;
      world.add(target);
      light.target = target;
      holder.userData.lightTarget = target;
    } else {
      light = new THREE.PointLight(0xffffff, 40, 0, 2);
    }
    light.userData.pick = obj.name;
    holder.add(light);
    holder.userData.light = light;
  } else if (obj.type === 'CAMERA') {
    const cam = new THREE.PerspectiveCamera(50, 1.6, 0.1, 1000);
    cam.userData.pick = obj.name;
    holder.add(cam);
    const helper = new THREE.CameraHelper(cam);
    helper.userData.pick = obj.name;
    holder.add(helper);
    holder.userData.cam = cam;
    holder.userData.helper = helper;
  } else {
    const axes = new THREE.AxesHelper(0.6);
    axes.userData.pick = obj.name;
    holder.add(axes);
  }
  return holder;
}

function updateHolder(holder, obj) {
  const info = state.data;
  if (obj.type === 'MESH' && obj.mesh && !obj.mesh.truncated) {
    const sig = `${obj.mesh.vertices.length}/${obj.mesh.triangles.length}/${obj.mesh.smooth ? 1 : 0}`;
    const mesh = holder.userData.mesh;
    if (holder.userData.sig !== sig) {
      mesh.geometry.dispose();
      mesh.geometry = buildGeometry(obj.mesh);
      holder.userData.sig = sig;
    }
    const material = info.materials.find((m) => m.name === obj.material);
    const want = JSON.stringify([
      state.shading, material?.color, material?.roughness, material?.metallic,
      material?.emissive, material?.emissive_strength, obj.mesh.smooth,
    ]);
    if (holder.userData.matSig !== want) {
      mesh.material.dispose();
      mesh.material = matFor(obj, material);
      holder.userData.matSig = want;
    }
  } else if (obj.type === 'LIGHT') {
    const linfo = info.lights.find((l) => l.name === obj.name);
    const light = holder.userData.light;
    if (linfo && light) {
      light.color.set(linfo.color || '#ffffff');
      const e = linfo.energy ?? 1000;
      if (light.isDirectionalLight) light.intensity = Math.max(0.1, e * 2.5);
      else if (light.isSpotLight) light.intensity = Math.max(1, e / 25);
      else light.intensity = Math.max(1, e / 25);
      if (holder.userData.marker) holder.userData.marker.material.color.set(linfo.color || '#ffd27f');
    }
  } else if (obj.type === 'CAMERA') {
    const cinfo = info.cameras.find((c) => c.name === obj.name);
    const cam = holder.userData.cam;
    if (cinfo && cam) {
      // lens(mm) -> vertical FOV (24 mm sensor height)
      const wantFov = THREE.MathUtils.radToDeg(2 * Math.atan(12 / (cinfo.lens || 50)));
      if (Math.abs(cam.fov - wantFov) > 0.01) {
        cam.fov = wantFov;
        cam.updateProjectionMatrix();
      }
    }
    holder.userData.helper?.update?.();
  }
}

function applyMatrix(holder, flat) {
  const m = new THREE.Matrix4().fromArray(flat);
  m.decompose(holder.position, holder.quaternion, holder.scale);
}

function disposeHolder(holder) {
  holder.traverse((c) => {
    c.geometry?.dispose?.();
    if (c.material) (Array.isArray(c.material) ? c.material : [c.material]).forEach((m) => m.dispose?.());
  });
  if (holder.userData.lightTarget) {
    world.remove(holder.userData.lightTarget);
    holder.userData.lightTarget.geometry?.dispose?.();
  }
}

let boxHelper = null;
function updateSelectionHelper() {
  if (boxHelper) {
    world.remove(boxHelper);
    boxHelper.geometry?.dispose();
    boxHelper = null;
  }
  const holder = state.selected && holders.get(state.selected);
  if (holder) {
    boxHelper = new THREE.BoxHelper(holder, 0xf39a50);
    boxHelper.userData.pick = state.selected;
    world.add(boxHelper);
  }
}

function syncScene(data, { full = true } = {}) {
  const prevSel = state.selected;
  state.data = data;
  if (state.selected && !data.objects.some((o) => o.name === state.selected)) state.selected = null;

  const live = new Set(data.objects.map((o) => o.name));
  for (const [name, holder] of holders) {
    if (!live.has(name)) {
      world.remove(holder);
      disposeHolder(holder);
      holders.delete(name);
    }
  }
  for (const obj of data.objects) {
    let holder = holders.get(obj.name);
    if (!holder) {
      holder = makeHolder(obj);
      holders.set(obj.name, holder);
      world.add(holder);
    }
    updateHolder(holder, obj);
    applyMatrix(holder, obj.world_matrix);
    holder.visible = obj.visible;
    if (holder.userData.lightTarget) {
      const fwd = new THREE.Vector3(0, 0, -1).applyQuaternion(holder.quaternion);
      holder.userData.lightTarget.position.copy(holder.position).addScaledVector(fwd, 8);
      holder.userData.lightTarget.updateMatrixWorld();
    }
    if (holder.userData.helper) holder.userData.helper.update?.();
  }
  if (full || prevSel !== state.selected) updateSelectionHelper();
  else if (boxHelper) boxHelper.update();

  renderObjectList();
  if (state.lastPanelSel !== state.selected || full || !panelFocused()) renderProperties();
  state.lastPanelSel = state.selected;
  renderTimeline();
}

function panelFocused() {
  const el = document.activeElement;
  return !!(el && $('#properties').contains(el));
}

async function refresh({ full = true } = {}) {
  const data = await api(full ? '/api/scene' : '/api/scene?mesh=0');
  syncScene(data, { full });
}

/* ------------------------------------------------------- object list ---- */
const TYPE_ICON = { MESH: '◆', LIGHT: '✷', CAMERA: '⌂', EMPTY: '⊙' };
function renderObjectList() {
  const objs = state.data.objects;
  $('#objectCount').textContent = objs.length;
  $('#objects').innerHTML = objs.length
    ? objs.map((o) => `
      <div class="object-row ${o.name === state.selected ? 'selected' : ''}" data-name="${esc(o.name)}">
        <span class="obj-icon">${TYPE_ICON[o.type] || '◇'}</span>
        <span class="obj-name">${esc(o.name)}</span>
        ${o.keyframes ? `<span class="kf-badge" title="${o.keyframes} keyframes">K${o.keyframes}</span>` : ''}
        <button class="eye ${o.visible ? '' : 'off'}" data-eye="${esc(o.name)}" title="Toggle visibility">${o.visible ? '◉' : '○'}</button>
      </div>`).join('')
    : '<div class="empty">No objects</div>';
  document.querySelectorAll('.object-row').forEach((el) => {
    el.addEventListener('click', (e) => {
      if (e.target.closest('[data-eye]')) return;
      selectObject(el.dataset.name);
    });
  });
  document.querySelectorAll('[data-eye]').forEach((el) => {
    el.addEventListener('click', async (e) => {
      e.stopPropagation();
      const name = el.dataset.eye;
      const obj = state.data.objects.find((o) => o.name === name);
      try {
        busy(true);
        await tool('set_visible', { name, visible: !obj.visible });
        await refresh({ full: false });
      } catch (err) { toast(err.message); } finally { busy(false); }
    });
  });
}

async function selectObject(name) {
  if (!name || state.selected === name) {
    state.selected = name || null;
    renderObjectList();
    renderProperties();
    updateSelectionHelper();
    return;
  }
  try {
    await tool('select', { name });
    await refresh({ full: false });
  } catch (err) { toast(err.message); }
}

/* ------------------------------------------------------ properties ------ */
function vecRow(label, key, arr, step = 0.1) {
  return `<div class="prop-label">${label}</div><div class="vectors">${['X', 'Y', 'Z'].map((a, i) => `
    <label><span class="axis-${i}">${a}</span>
      <input type="number" step="${step}" data-key="${key}" data-index="${i}" value="${Number(arr[i].toFixed(3))}">
    </label>`).join('')}</div>`;
}

function renderProperties() {
  const panel = $('#properties');
  const o = state.data.objects.find((x) => x.name === state.selected);
  if (!o) {
    panel.innerHTML = '<div class="empty-props">◇<br><b>No object selected</b><br>Select an object to edit its properties</div>';
    return;
  }
  const material = state.data.materials.find((m) => m.name === o.material);
  const isMesh = o.type === 'MESH';
  const light = state.data.lights.find((l) => l.name === o.name);
  const cam = state.data.cameras.find((c) => c.name === o.name);

  let extra = '';
  if (isMesh) {
    extra += `
      <div class="divider"></div><div class="prop-subtitle">MATERIAL ${o.material ? `· ${esc(o.material)}` : ''}</div>
      <div class="color-row"><span>Base color</span><input type="color" id="mColor" value="${material?.color || '#b8bac0'}"></div>
      <div class="slider-row"><span>Roughness</span><input type="range" id="mRough" min="0" max="1" step="0.01" value="${material?.roughness ?? 0.5}"><b id="mRoughV">${(material?.roughness ?? 0.5).toFixed(2)}</b></div>
      <div class="slider-row"><span>Metallic</span><input type="range" id="mMetal" min="0" max="1" step="0.01" value="${material?.metallic ?? 0}"><b id="mMetalV">${(material?.metallic ?? 0).toFixed(2)}</b></div>
      <div class="color-row"><span>Emission</span><input type="color" id="mEmit" value="${material?.emissive || '#000000'}"></div>
      <div class="slider-row"><span>Emit strength</span><input type="range" id="mEmitS" min="0" max="10" step="0.1" value="${material?.emissive_strength ?? 0}"><b id="mEmitSV">${(material?.emissive_strength ?? 0).toFixed(1)}</b></div>
      <div class="btn-row">
        <button id="shadeSmooth" class="${isSmooth(o) ? 'on' : ''}">Smooth</button>
        <button id="shadeFlat" class="${isSmooth(o) ? '' : 'on'}">Flat</button>
      </div>
      <div class="divider"></div><div class="prop-subtitle">MODIFIERS ${o.modifiers.length ? `· ${o.modifiers.length}` : ''}</div>
      <div class="mod-list">${o.modifiers.length
        ? o.modifiers.map((m) => `<div class="mod-item"><span>◈ ${esc(m.name)}</span><small>${esc(m.type)}</small><button data-rmmod="${esc(m.name)}">×</button></div>`).join('')
        : '<div class="mod-empty">No modifiers</div>'}</div>
      <div class="add-row"><select id="modType">
        <option value="SUBSURF">Subdivision Surface</option><option value="BEVEL">Bevel</option>
        <option value="SOLIDIFY">Solidify</option><option value="ARRAY">Array</option>
        <option value="MIRROR">Mirror</option><option value="WIREFRAME">Wireframe</option>
        <option value="DECIMATE">Decimate</option><option value="TRIANGULATE">Triangulate</option>
        <option value="SMOOTH">Smooth</option><option value="EDGE_SPLIT">Edge Split</option>
      </select><button id="addMod">＋ Add</button></div>`;
  }
  if (light) {
    extra += `
      <div class="divider"></div><div class="prop-subtitle">LIGHT</div>
      <div class="color-row"><span>Color</span><input type="color" id="lColor" value="${light.color}"></div>
      <div class="slider-row"><span>Energy (W)</span><input type="range" id="lEnergy" min="0" max="${light.type === 'SUN' ? 10 : 5000}" step="${light.type === 'SUN' ? 0.1 : 10}" value="${light.energy}"><b id="lEnergyV">${light.energy}</b></div>`;
  }
  if (cam) {
    extra += `
      <div class="divider"></div><div class="prop-subtitle">LENS</div>
      <div class="slider-row"><span>Focal (mm)</span><input type="range" id="cLens" min="10" max="250" step="1" value="${cam.lens}"><b id="cLensV">${cam.lens}</b></div>`;
  }

  panel.innerHTML = `
    <div class="selected-title"><span>${TYPE_ICON[o.type] || '◇'}</span>
      <div><strong>${esc(o.name)}</strong><small>${esc(o.type)}${isMesh ? ' · MESH' : ''} · ${o.keyframes} KF</small></div>
      <button id="delObj" title="Delete object">×</button></div>
    <div class="divider"></div><div class="prop-subtitle">TRANSFORM</div>
    ${vecRow('Location', 'location', o.location)}
    ${vecRow('Rotation °', 'rotation_deg', o.rotation_deg)}
    ${vecRow('Scale', 'scale', o.scale)}
    ${extra}
    <div class="divider"></div>
    <div class="btn-row"><button id="clearAnim">Clear animation</button><button id="dupObj">Duplicate</button></div>`;

  panel.querySelectorAll('[data-key]').forEach((input) => {
    input.addEventListener('change', async () => {
      const v = Number(input.value);
      if (!Number.isFinite(v)) return renderProperties();
      const key = input.dataset.key;
      const arr = [...o[key]];
      arr[Number(input.dataset.index)] = v;
      try {
        busy(true);
        await tool('transform', { name: o.name, [key]: arr });
        await refresh({ full: false });
      } catch (err) { toast(err.message); } finally { busy(false); }
    });
  });

  $('#delObj').addEventListener('click', () => deleteSelected());
  $('#dupObj').addEventListener('click', async () => {
    try {
      busy(true);
      const r = await tool('duplicate', { name: o.name });
      state.selected = r.object.name;
      await refresh();
    } catch (err) { toast(err.message); } finally { busy(false); }
  });
  $('#clearAnim').addEventListener('click', async () => {
    try {
      busy(true);
      await tool('clear_keyframes', { name: o.name });
      await refresh({ full: false });
      toast('Animation cleared');
    } catch (err) { toast(err.message); } finally { busy(false); }
  });

  if (isMesh) bindMaterialPanel(o);
  if (light) bindLightPanel(o, light);
  if (cam) bindCamPanel(o, cam);
}

function isSmooth(o) {
  return o.mesh ? !!o.mesh.smooth : false;
}

async function ensureMaterial(obj) {
  if (obj.material) return obj.material;
  const name = `${obj.name}_mat`;
  const exists = state.data.materials.some((m) => m.name === name);
  if (!exists) await tool('material', { action: 'create', name, color: '#b8bac0' });
  await tool('material', { action: 'assign', object_name: obj.name, material_name: name });
  return name;
}

function bindMaterialPanel(o) {
  const update = async (patch) => {
    try {
      busy(true);
      const matName = await ensureMaterial(state.data.objects.find((x) => x.name === o.name));
      await tool('material', { action: 'update', name: matName, ...patch });
      await refresh({ full: false });
    } catch (err) { toast(err.message); } finally { busy(false); }
  };
  $('#mColor').addEventListener('change', (e) => update({ color: e.target.value }));
  $('#mEmit').addEventListener('change', (e) => update({ emissive: e.target.value }));
  const bindSlider = (id, vid, key, fmt = (v) => v) => {
    const el = $(id);
    el.addEventListener('change', () => update({ [key]: Number(el.value) }));
    el.addEventListener('input', () => { $(vid).textContent = fmt(Number(el.value)); });
  };
  bindSlider('#mRough', '#mRoughV', 'roughness', (v) => v.toFixed(2));
  bindSlider('#mMetal', '#mMetalV', 'metallic', (v) => v.toFixed(2));
  bindSlider('#mEmitS', '#mEmitSV', 'emissive_strength', (v) => v.toFixed(1));

  const shade = (smooth) => async () => {
    try {
      busy(true);
      await tool('shade', { name: o.name, smooth });
      await refresh();
    } catch (err) { toast(err.message); } finally { busy(false); }
  };
  $('#shadeSmooth').addEventListener('click', shade(true));
  $('#shadeFlat').addEventListener('click', shade(false));

  $('#addMod').addEventListener('click', async () => {
    try {
      busy(true);
      await tool('modifier', { action: 'add', object: o.name, type: $('#modType').value });
      await refresh();
    } catch (err) { toast(err.message); } finally { busy(false); }
  });
  document.querySelectorAll('[data-rmmod]').forEach((btn) => {
    btn.addEventListener('click', async () => {
      try {
        busy(true);
        await tool('modifier', { action: 'remove', object: o.name, name: btn.dataset.rmmod });
        await refresh();
      } catch (err) { toast(err.message); } finally { busy(false); }
    });
  });
}

function bindLightPanel(o, light) {
  $('#lColor').addEventListener('change', async (e) => {
    try { busy(true); await tool('light', { action: 'update', name: o.name, color: e.target.value }); await refresh({ full: false }); }
    catch (err) { toast(err.message); } finally { busy(false); }
  });
  const el = $('#lEnergy');
  el.addEventListener('input', () => { $('#lEnergyV').textContent = el.value; });
  el.addEventListener('change', async () => {
    try { busy(true); await tool('light', { action: 'update', name: o.name, energy: Number(el.value) }); await refresh({ full: false }); }
    catch (err) { toast(err.message); } finally { busy(false); }
  });
}

function bindCamPanel(o, cam) {
  const el = $('#cLens');
  el.addEventListener('input', () => { $('#cLensV').textContent = el.value; });
  el.addEventListener('change', async () => {
    try { busy(true); await tool('camera', { action: 'update', name: o.name, lens: Number(el.value) }); await refresh({ full: false }); }
    catch (err) { toast(err.message); } finally { busy(false); }
  });
}

async function deleteSelected() {
  const name = state.selected;
  if (!name) return;
  if (!confirm(`Delete "${name}"?`)) return;
  try {
    busy(true);
    await tool('delete_object', { name });
    state.selected = null;
    await refresh();
  } catch (err) { toast(err.message); } finally { busy(false); }
}

/* ------------------------------------------------------- timeline ------- */
function renderTimeline() {
  const d = state.data;
  $('#frame').value = d.frame;
  $('#frameLabel').textContent = d.frame;
  $('#frameEnd').textContent = `/ ${d.frame_end}`;
  $('#playBtn').textContent = state.playing ? '⏸' : '▶';
  $('#playBtn').classList.toggle('on', state.playing);
  const sel = d.objects.find((o) => o.name === state.selected);
  $('#keyNote').textContent = sel
    ? `${sel.keyframes} keyframes on ${sel.name}`
    : 'Select an object to key it';
  const span = d.frame_end - d.frame_start;
  const ticks = [];
  for (let i = 0; i <= 10; i++) ticks.push(Math.round(d.frame_start + (span * i) / 10));
  $('#ticks').innerHTML = ticks.map((t) => `<span>${t}</span>`).join('');
  const pct = span > 0 ? (d.frame - d.frame_start) / span : 0;
  $('#playhead').style.left = `calc(20px + (100% - 40px) * ${pct})`;
}

async function setFrame(n, { fast = false } = {}) {
  const d = state.data;
  const frame = Math.max(d.frame_start, Math.min(d.frame_end, Math.round(n)));
  try {
    if (fast) {
      const r = await tool('set_frame', { frame });
      state.data.frame = r.frame;
      for (const [name, flat] of Object.entries(r.transforms)) {
        const h = holders.get(name);
        if (h) applyMatrix(h, flat);
      }
      if (boxHelper) boxHelper.update();
      $('#frame').value = r.frame;
      $('#frameLabel').textContent = r.frame;
      const pct = (r.frame - d.frame_start) / Math.max(1, d.frame_end - d.frame_start);
      $('#playhead').style.left = `calc(20px + (100% - 40px) * ${pct})`;
    } else {
      busy(true);
      await tool('set_frame', { frame });
      await refresh({ full: false });
    }
  } catch (err) { toast(err.message); } finally { busy(false); }
}

async function togglePlay() {
  if (state.playing) { stopPlay(); return; }
  const d = state.data;
  try {
    busy(true);
    const span = d.frame_end - d.frame_start;
    const step = Math.max(1, Math.ceil(span / 400));
    const r = await tool('evaluate_frames', {
      frame_start: d.frame_start, frame_end: d.frame_end, step, restore_frame: d.frame,
    });
    state.playCache = r.samples;
    state.playStep = step;
    state.playFps = r.fps || 24;
    state.playing = true;
    state.playStart = performance.now();
    state.playStartFrame = d.frame;
    renderTimeline();
    requestAnimationFrame(playTick);
  } catch (err) { toast(err.message); }
  finally { busy(false); }
}

function playTick(now) {
  if (!state.playing) return;
  const cache = state.playCache;
  const elapsed = (now - state.playStart) / 1000;
  const frameFloat = state.playStartFrame + elapsed * state.playFps;
  const d = state.data;
  if (frameFloat >= d.frame_end) {
    state.playStart = now;
    state.playStartFrame = d.frame_start;
  }
  const f = Math.max(d.frame_start, Math.min(d.frame_end, frameFloat));
  const idx = Math.min(cache.length - 1, Math.max(0, Math.round((f - d.frame_start) / state.playStep)));
  const sample = cache[idx];
  if (sample) {
    for (const [name, flat] of Object.entries(sample.transforms)) {
      const h = holders.get(name);
      if (h) applyMatrix(h, flat);
    }
    if (boxHelper) boxHelper.update();
    $('#frameLabel').textContent = sample.frame;
    $('#frame').value = sample.frame;
  }
  requestAnimationFrame(playTick);
}

function stopPlay() {
  state.playing = false;
  const frame = Number($('#frame').value) || state.data.frame;
  state.playCache = null;
  renderTimeline();
  setFrame(frame, { fast: true }).then(() => refresh({ full: false })).catch(() => {});
}

/* ------------------------------------------------------- viewport ------- */
const ray = new THREE.Raycaster();
const pointer = new THREE.Vector2();
let downPos = null;
renderer.domElement.addEventListener('pointerdown', (e) => { downPos = [e.clientX, e.clientY]; });
renderer.domElement.addEventListener('pointerup', (e) => {
  if (!downPos || Math.hypot(e.clientX - downPos[0], e.clientY - downPos[1]) > 4) return;
  const r = renderer.domElement.getBoundingClientRect();
  pointer.set(((e.clientX - r.left) / r.width) * 2 - 1, -((e.clientY - r.top) / r.height) * 2 + 1);
  ray.setFromCamera(pointer, cam3d);
  const hits = ray.intersectObjects(world.children, true);
  for (const hit of hits) {
    let node = hit.object;
    let name = null;
    while (node) {
      if (node.userData?.pick) { name = node.userData.pick; break; }
      if (node.userData?.name) { name = node.userData.name; break; }
      node = node.parent;
    }
    if (name) { selectObject(name); return; }
  }
  selectObject(null);
});

function resize() {
  const { clientWidth: w, clientHeight: h } = viewport;
  if (!w || !h) return;
  renderer.setSize(w, h);
  if (cam3d.isPerspectiveCamera) {
    cam3d.aspect = w / h;
  } else {
    const frust = 12;
    cam3d.left = -frust * (w / h);
    cam3d.right = frust * (w / h);
    cam3d.top = frust;
    cam3d.bottom = -frust;
  }
  cam3d.updateProjectionMatrix();
}
new ResizeObserver(resize).observe(viewport);

function animate() {
  requestAnimationFrame(animate);
  controls.update();
  renderer.render(scene, cam3d);
}
animate();

$('#resetView').addEventListener('click', () => {
  cam3d.position.set(8, -10, 7);
  controls.target.set(0, 0, 1);
  controls.update();
});

$('#projToggle').addEventListener('click', () => {
  const pos = cam3d.position.clone();
  const target = controls.target.clone();
  perspective = !perspective;
  controls.object = perspective
    ? new THREE.PerspectiveCamera(45, 1, 0.1, 2000)
    : new THREE.OrthographicCamera(-10, 10, 10, -10, 0.1, 2000);
  cam3d = controls.object;
  cam3d.up.set(0, 0, 1);
  cam3d.position.copy(pos);
  controls.target.copy(target);
  controls.update();
  $('#projToggle').textContent = perspective ? 'PERSP' : 'ORTHO';
  resize();
});

$('#snapshot').addEventListener('click', () => {
  renderer.render(scene, cam3d);
  const a = document.createElement('a');
  a.download = 'viewport.png';
  a.href = renderer.domElement.toDataURL('image/png');
  a.click();
});

/* -------------------------------------------------- shading / render ---- */
function setShading(mode) {
  state.shading = mode;
  document.querySelectorAll('#shadingTabs span').forEach((el) => {
    el.classList.toggle('active-tab', el.dataset.mode === mode);
  });
  $('#shadingLabel').textContent = mode.toUpperCase();
  if (mode === 'rendered') {
    if (state.lastRender) showRenderOverlay();
    else doRender();
    return;
  }
  hideRenderOverlay();
  // Force material rebuild on every holder.
  for (const holder of holders.values()) holder.userData.matSig = null;
  if (state.data) syncScene(state.data, { full: false });
}
$('#shadingTabs').addEventListener('click', (e) => {
  const mode = e.target.dataset?.mode;
  if (mode) setShading(mode);
});

function showRenderOverlay() {
  $('#renderImg').src = state.lastRender.url;
  $('#renderInfo').textContent = `Cycles · CPU · ${state.lastRender.width}×${state.lastRender.height} · ${state.lastRender.samples} samples · ${state.lastRender.seconds}s`;
  $('#renderDl').href = state.lastRender.url;
  $('#renderOverlay').classList.remove('hidden');
}
function hideRenderOverlay() {
  $('#renderOverlay').classList.add('hidden');
}
$('#renderClose').addEventListener('click', () => {
  hideRenderOverlay();
  if (state.shading === 'rendered') setShading('material');
});

async function doRender() {
  if (state.busy) return;
  try {
    busy(true);
    $('#spinner').classList.remove('hidden');
    $('#spinText').textContent = 'Rendering with Cycles (CPU)…';
    const r = await tool('render', { width: 960, height: 540, samples: 24 });
    state.lastRender = { ...r, url: `${r.url}?t=${Date.now()}` };
    showRenderOverlay();
    toast(`Cycles render finished in ${r.seconds}s`);
  } catch (err) {
    toast(err.message, 5000);
    if (state.shading === 'rendered') setShading('material');
  } finally {
    busy(false);
    $('#spinner').classList.add('hidden');
  }
}
$('#renderBtn').addEventListener('click', doRender);

/* ------------------------------------------------------- .blend I/O ----- */
$('#saveBlend').addEventListener('click', async () => {
  try {
    busy(true);
    const r = await fetch('/api/blend/download');
    if (!r.ok) throw new Error((await r.json()).error || 'Save failed');
    const blob = await r.blob();
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = 'scene.blend';
    a.click();
    URL.revokeObjectURL(a.href);
    toast('scene.blend downloaded');
  } catch (err) { toast(err.message, 5000); } finally { busy(false); }
});
$('#loadBlend').addEventListener('click', () => $('#fileInput').click());
$('#fileInput').addEventListener('change', async (e) => {
  const file = e.target.files[0];
  e.target.value = '';
  if (!file) return;
  try {
    busy(true);
    $('#spinner').classList.remove('hidden');
    $('#spinText').textContent = `Opening ${file.name}…`;
    await api('/api/blend/upload', { method: 'POST', body: file });
    state.selected = null;
    state.lastRender = null;
    hideRenderOverlay();
    await refresh();
    toast(`Loaded ${file.name}`);
  } catch (err) { toast(err.message, 5000); }
  finally { busy(false); $('#spinner').classList.add('hidden'); }
});

/* ---------------------------------------------------------- actions ----- */
async function addObject(type) {
  try {
    busy(true);
    const r = await tool('add_object', { type, location: [0, 0, type === 'plane' || type === 'grid' || type === 'circle' ? 0 : 1] });
    state.selected = r.object.name;
    await refresh();
  } catch (err) { toast(err.message); } finally { busy(false); }
}
$('#add').addEventListener('click', () => addObject($('#primitive').value));
document.querySelectorAll('[data-add]').forEach((b) => b.addEventListener('click', () => addObject(b.dataset.add)));
document.querySelectorAll('[data-add-light]').forEach((b) => b.addEventListener('click', async () => {
  try {
    busy(true);
    const r = await tool('light', { action: 'add', type: b.dataset.addLight, location: [4, -4, 6] });
    state.selected = r.light.name;
    await refresh();
  } catch (err) { toast(err.message); } finally { busy(false); }
}));

$('#frame').addEventListener('change', (e) => setFrame(Number(e.target.value)));
$('#prev').addEventListener('click', () => setFrame(state.data.frame - 1, { fast: true }));
$('#next').addEventListener('click', () => setFrame(state.data.frame + 1, { fast: true }));
$('#playBtn').addEventListener('click', togglePlay);
$('#keyframe').addEventListener('click', async () => {
  if (!state.selected) { toast('Select an object first'); return; }
  try {
    busy(true);
    await tool('keyframe', { object_name: state.selected, frame: state.data.frame });
    await refresh({ full: false });
    toast(`Keyed ${state.selected} @ frame ${state.data.frame}`);
  } catch (err) { toast(err.message); } finally { busy(false); }
});

window.addEventListener('keydown', (e) => {
  const tag = document.activeElement?.tagName;
  if (tag === 'INPUT' || tag === 'SELECT' || tag === 'TEXTAREA') return;
  if (e.key === 'Delete' || e.key === 'Backspace') {
    if (state.selected) { e.preventDefault(); deleteSelected(); }
  } else if (e.key === ' ') {
    e.preventDefault();
    togglePlay();
  } else if (e.key === 'ArrowLeft') setFrame(state.data.frame - 1, { fast: true });
  else if (e.key === 'ArrowRight') setFrame(state.data.frame + 1, { fast: true });
  else if (e.key === 'k' || e.key === 'K') $('#keyframe').click();
});

/* ------------------------------------------------------- assistant ------- */
$('#chatForm').addEventListener('submit', async (e) => {
  e.preventDefault();
  const input = $('#message');
  const message = input.value.trim();
  if (!message || state.busy) return;
  input.value = '';
  const log = $('#chatlog');
  const you = document.createElement('p');
  you.className = 'chat-user';
  you.textContent = message;
  log.append(you);
  try {
    busy(true);
    $('#aiStatus').textContent = 'Sonnet is thinking…';
    const r = await api('/api/chat', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ message }),
    });
    const reply = document.createElement('p');
    reply.textContent = r.reply;
    log.append(reply);
    await refresh();
  } catch (err) {
    const reply = document.createElement('p');
    reply.className = 'error';
    reply.textContent = err.message;
    log.append(reply);
  } finally {
    busy(false);
    log.scrollTop = log.scrollHeight;
    updateAiStatus();
  }
});

async function updateAiStatus() {
  try {
    const s = await api('/api/status');
    $('#aiStatus').textContent = s.sonnet.configured
      ? `Sonnet ready · ${s.sonnet.model}`
      : 'Sonnet needs ANTHROPIC_API_KEY on the server';
    $('#engineStatus').textContent = `engine ${s.engine.version}`;
    $('#barEngine').textContent = `BLENDER ENGINE ${s.engine.version} · ${s.renderer.engine} ${s.renderer.device}`;
    $('#aiModel').textContent = `SONNET · ${s.sonnet.model.replace('claude-', '').toUpperCase()}`;
  } catch {
    $('#engineStatus').textContent = 'engine offline';
  }
}

/* ------------------------------------------------------------ boot ------- */
refresh()
  .then(() => updateAiStatus())
  .catch((err) => {
    $('#engineStatus').textContent = 'engine offline';
    toast(err.message, 8000);
  });
