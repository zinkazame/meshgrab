import * as THREE from 'three';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
import { RoomEnvironment } from 'three/examples/jsm/environments/RoomEnvironment.js';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { DRACOLoader } from 'three/examples/jsm/loaders/DRACOLoader.js';
import { MeshoptDecoder } from 'three/examples/jsm/libs/meshopt_decoder.module.js';
import { OBJLoader } from 'three/examples/jsm/loaders/OBJLoader.js';
import { MTLLoader } from 'three/examples/jsm/loaders/MTLLoader.js';
import { FBXLoader } from 'three/examples/jsm/loaders/FBXLoader.js';
import { STLLoader } from 'three/examples/jsm/loaders/STLLoader.js';
import { ThreeMFLoader } from 'three/examples/jsm/loaders/3MFLoader.js';
import { PLYLoader } from 'three/examples/jsm/loaders/PLYLoader.js';
import { ColladaLoader } from 'three/examples/jsm/loaders/ColladaLoader.js';
import { TDSLoader } from 'three/examples/jsm/loaders/TDSLoader.js';
import { USDZLoader } from 'three/examples/jsm/loaders/USDZLoader.js';
import { zipSync, unzipSync } from 'fflate';
import { sniffBytes, fmtBytes, extFromUrl, filenameFromUrl } from './lib/sniff.js';
import { fetchModel } from './lib/transfer.js';
import { collectTextures, matList, imgSize, SLOTS, SLOT_CHANNEL, safeName, textureImageData, imageDataToCanvas, canvasToBlob,
  extractChannel, flipNormalGreen, dropAlpha, alphaToGray, hasAlpha, newCanvas, replaceTextureImage } from './lib/textures.js';
import { exportFormats, zipFiles, FORMATS } from './lib/exporters.js';

const $ = (s) => document.querySelector(s);
const isExt = typeof chrome !== 'undefined' && !!chrome.runtime?.getURL;
const asset = (p) => (isExt ? chrome.runtime.getURL(p) : p);

// ------------------------------------------------------------------ UI helpers
const statusEl = $('#status');
const status = (t, cls = '') => { statusEl.textContent = t || ''; statusEl.className = 'status ' + cls; };
const busyEl = $('#busy');
function busy(text, p) {
  if (text == null) { busyEl.hidden = true; return; }
  busyEl.hidden = false; $('#busytx').textContent = text; $('#busybar').style.width = (p == null ? 5 : Math.round(p * 100)) + '%';
}
const tick = () => new Promise((r) => setTimeout(r, 0));
function save(data, name, type = 'application/octet-stream') {
  const blob = data instanceof Blob ? data : new Blob([data], { type });
  const url = URL.createObjectURL(blob); const a = document.createElement('a');
  a.href = url; a.download = name; document.body.appendChild(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 30000);
}
document.querySelectorAll('#tabs button').forEach((b) => (b.onclick = () => {
  document.querySelectorAll('#tabs button').forEach((x) => x.classList.toggle('on', x === b));
  document.querySelectorAll('.panel').forEach((p) => p.classList.toggle('on', p.id === 'p-' + b.dataset.t));
}));

// ------------------------------------------------------------------ viewer
const canvas = $('#cv');
const renderer = new THREE.WebGLRenderer({ canvas, antialias: true, preserveDrawingBuffer: true });
renderer.setPixelRatio(Math.min(devicePixelRatio, 2));
renderer.toneMapping = THREE.ACESFilmicToneMapping;
const scene = new THREE.Scene(); scene.background = new THREE.Color('#14161b');
const pmrem = new THREE.PMREMGenerator(renderer);
scene.environment = pmrem.fromScene(new RoomEnvironment(), 0.04).texture;
const camera = new THREE.PerspectiveCamera(45, 1, 0.01, 1000); camera.position.set(2, 1.5, 3);
const controls = new OrbitControls(camera, canvas); controls.enableDamping = true;
const grid = new THREE.GridHelper(10, 20, 0x555a66, 0x2a2e38); scene.add(grid);
let modelRoot = null, modelName = 'model', modelInfo = {};
function resize() {
  const m = $('#view'); const w = m.clientWidth, h = m.clientHeight;
  renderer.setSize(w, h, false); camera.aspect = w / h; camera.updateProjectionMatrix();
}
new ResizeObserver(resize).observe($('#view')); resize();
renderer.setAnimationLoop(() => { controls.update(); renderer.render(scene, camera); });
$('#v-wire').onchange = (e) => { for (const m of matList(modelRoot || scene)) m.wireframe = e.target.checked; };
$('#v-clay').onchange = (e) => { scene.overrideMaterial = e.target.checked ? new THREE.MeshStandardMaterial({ color: 0xb8bcc8, roughness: 0.8 }) : null; };
$('#v-grid').onchange = (e) => (grid.visible = e.target.checked);
$('#v-rot').onchange = (e) => (controls.autoRotate = e.target.checked);
$('#v-bg').oninput = (e) => (scene.background = new THREE.Color(e.target.value));
$('#v-exp').oninput = (e) => (renderer.toneMappingExposure = +e.target.value);

function frame(obj) {
  const box = new THREE.Box3().setFromObject(obj); if (box.isEmpty()) return;
  const size = box.getSize(new THREE.Vector3()), c = box.getCenter(new THREE.Vector3());
  const r = Math.max(size.x, size.y, size.z) || 1;
  controls.target.copy(c);
  camera.position.copy(c).add(new THREE.Vector3(1, 0.7, 1.4).normalize().multiplyScalar(r * 1.9));
  camera.near = r / 500; camera.far = r * 200; camera.updateProjectionMatrix();
  grid.scale.setScalar(Math.max(r / 5, 0.0001)); grid.position.set(c.x, box.min.y, c.z);
  controls.update(); return size;
}

// ------------------------------------------------------------------ loaders
let dracoLoader;
function getDraco() {
  if (dracoLoader) return dracoLoader;
  const d = new DRACOLoader();
  if (isExt) {
    d.decoderPending = (async () => {
      d.decoderConfig.wasmBinary = await (await fetch(asset('draco/draco_decoder.wasm'))).arrayBuffer();
      d.workerSourceURL = asset('draco-worker.js');
    })();
  } else d.setDecoderPath('draco/');
  return (dracoLoader = d);
}
const baseOf = (u) => decodeURIComponent(u.split(/[?#]/)[0]).split('/').pop().toLowerCase();
const PRIORITY = ['glb', 'gltf', 'vrm', 'fbx', 'obj', 'stl', '3mf', 'ply', 'dae', '3ds', 'drc', 'usdz'];

// files: [{name, blob}] ; primary chosen by extension priority. basePath for network loads.
async function loadFiles(files, { basePath = '', label } = {}) {
  const sibling = new Map(files.map((f) => [f.name.split('/').pop().toLowerCase(), f]));
  const prim = [...files].sort((a, b) => PRIORITY.indexOf(extOf(a.name)) - PRIORITY.indexOf(extOf(b.name)))
    .find((f) => PRIORITY.includes(extOf(f.name)));
  if (!prim) throw new Error('No supported 3D file found (GLB, glTF, OBJ, FBX, STL, 3MF, PLY, DAE, 3DS, DRC, USDZ).');
  const urls = new Map(); const url = (f) => { if (!urls.has(f)) urls.set(f, URL.createObjectURL(f.blob)); return urls.get(f); };
  const mgr = new THREE.LoadingManager();
  mgr.setURLModifier((u) => { const f = sibling.get(baseOf(u)); return f ? url(f) : u; });
  const ext = extOf(prim.name);
  const buf = await prim.blob.arrayBuffer();
  const nbytes = buf.byteLength;
  let obj;
  if (ext === 'glb' || ext === 'gltf' || ext === 'vrm') {
    const l = new GLTFLoader(mgr); l.setDRACOLoader(getDraco()); l.setMeshoptDecoder(MeshoptDecoder);
    const g = await new Promise((res, rej) => l.parse(ext === 'gltf' ? new TextDecoder().decode(buf) : buf, basePath, res, rej));
    obj = g.scene; obj.animations = g.animations || [];
    obj.userData.gltfExt = g.parser?.json?.extensionsUsed;
  } else if (ext === 'fbx') {
    obj = new FBXLoader(mgr).parse(buf, basePath);
  } else if (ext === 'obj') {
    const text = new TextDecoder().decode(buf); const ol = new OBJLoader(mgr);
    let mtl = [...sibling.values()].find((f) => extOf(f.name) === 'mtl');
    let mtlText = mtl && (await mtl.blob.text());
    if (!mtlText && basePath) { const m = text.match(/^\s*mtllib\s+(.+?)\s*$/m); if (m) { try { const r = await fetch(basePath + m[1], { credentials: 'include' }); if (r.ok) mtlText = await r.text(); } catch {} } }
    if (mtlText) { const m = new MTLLoader(mgr).parse(mtlText, basePath); m.preload(); ol.setMaterials(m); }
    obj = ol.parse(text);
  } else if (ext === 'stl') {
    obj = new THREE.Mesh(new STLLoader().parse(buf), new THREE.MeshStandardMaterial({ color: 0xc9ccd6, roughness: 0.6, metalness: 0.1 }));
  } else if (ext === '3mf') {
    obj = new ThreeMFLoader(mgr).parse(buf);
  } else if (ext === 'ply') {
    const g = new PLYLoader().parse(buf); if (!g.attributes.normal && g.index) g.computeVertexNormals();
    obj = g.index || g.attributes.normal ? new THREE.Mesh(g, new THREE.MeshStandardMaterial({ color: 0xc9ccd6, vertexColors: !!g.attributes.color, roughness: 0.7 }))
      : new THREE.Points(g, new THREE.PointsMaterial({ size: 0.01, vertexColors: !!g.attributes.color }));
  } else if (ext === 'dae') {
    obj = new ColladaLoader(mgr).parse(new TextDecoder().decode(buf), basePath).scene;
  } else if (ext === '3ds') {
    obj = new TDSLoader(mgr).parse(buf, basePath);
  } else if (ext === 'drc') {
    const g = await new Promise((res, rej) => getDraco().parse(buf, res, rej));
    if (!g.attributes.normal) g.computeVertexNormals();
    obj = new THREE.Mesh(g, new THREE.MeshStandardMaterial({ color: 0xc9ccd6, roughness: 0.7 }));
  } else if (ext === 'usdz') {
    obj = await new USDZLoader(mgr).parse(buf);
  }
  setTimeout(() => urls.forEach((u) => URL.revokeObjectURL(u)), 120000);
  showModel(obj, label || prim.name, ext, nbytes);
}
const extOf = (n) => (n.match(/\.([a-z0-9]+)$/i)?.[1] || '').toLowerCase();

function disposeModel() {
  if (!modelRoot) return;
  scene.remove(modelRoot);
  modelRoot.traverse((o) => { o.geometry?.dispose?.(); });
  for (const m of matList(modelRoot)) { for (const s of Object.keys(SLOTS)) m[s]?.dispose?.(); m.dispose(); }
  modelRoot = null;
}
function showModel(obj, name, ext, bytes) {
  disposeModel();
  modelRoot = obj; modelName = name; scene.add(obj);
  obj.traverse((o) => { if (o.isMesh) o.frustumCulled = false; });
  $('#v-wire').checked = false; $('#v-clay').checked = false; scene.overrideMaterial = null;
  const size = frame(obj);
  let tris = 0, verts = 0, meshes = 0;
  obj.traverse((o) => { if (o.isMesh && o.geometry?.attributes?.position) { meshes++; const g = o.geometry; verts += g.attributes.position.count; tris += (g.index ? g.index.count : g.attributes.position.count) / 3; } });
  const texs = collectTextures(obj);
  modelInfo = { ext, bytes };
  const rows = [['File', name], ['Format', ext.toUpperCase() + ' · ' + fmtBytes(bytes)], ['Meshes', meshes], ['Triangles', Math.round(tris).toLocaleString()], ['Vertices', verts.toLocaleString()],
    ['Materials', matList(obj).length], ['Textures', texs.length], ['Size', size ? [size.x, size.y, size.z].map((v) => +v.toPrecision(4)).join(' × ') + ' units' : '—']];
  if (obj.animations?.length) rows.push(['Animations', obj.animations.length]);
  $('#stats').innerHTML = rows.map(([k, v]) => `<b>${k}</b><span>${String(v).replace(/</g, '&lt;')}</span>`).join('');
  document.title = name + ' — MeshGrab';
  refreshTextures();
  status(`Loaded ${name}`, 'ok');
}

// ------------------------------------------------------------------ input
async function loadFromList(list) {
  busy('Loading…');
  try {
    const files = [...list].map((f) => ({ name: f.name, blob: f }));
    await loadFiles(files);
  } catch (e) { console.error(e); status('Load failed: ' + (e.message || e), 'err'); }
  busy(null);
}
$('#file').onchange = (e) => loadFromList(e.target.files);
let dragDepth = 0;
addEventListener('dragenter', (e) => { e.preventDefault(); dragDepth++; $('#drop').hidden = false; });
addEventListener('dragleave', () => { if (--dragDepth <= 0) { dragDepth = 0; $('#drop').hidden = true; } });
addEventListener('dragover', (e) => e.preventDefault());
addEventListener('drop', (e) => { e.preventDefault(); dragDepth = 0; $('#drop').hidden = true; if (e.dataTransfer.files.length) loadFromList(e.dataTransfer.files); });

async function loadFromUrl(url, { ext = '', name = '', tab, frame = 0 } = {}) {
  busy('Downloading model…', 0);
  try {
    const blob = await fetchModel(url, { tabId: tab, frameId: frame, onProgress: (p) => busy('Downloading model…', p) });
    ext = (ext || extFromUrl(url)).toLowerCase();
    const head = new Uint8Array(await blob.slice(0, 512).arrayBuffer());
    const sn = sniffBytes(head); if (sn) ext = sn;
    if (/^scene:/.test(url)) ext = 'glb';
    if (!PRIORITY.includes(ext)) throw new Error('Could not recognise this link as a 3D model (type: ' + (ext || 'unknown') + ').');
    name = name || filenameFromUrl(url, ext);
    const fname = extOf(name) === ext ? name : name.replace(/\.[^.]*$/, '') + '.' + ext;
    const basePath = /^https?:/.test(url) ? url.slice(0, url.lastIndexOf('/') + 1) : '';
    busy('Parsing…'); await tick();
    await loadFiles([{ name: fname, blob }], { basePath });
  } catch (e) { console.error(e); status('Could not load model: ' + (e.message || e), 'err'); }
  busy(null);
}
async function loadFromParams() {
  const q = new URLSearchParams(location.search); const url = q.get('url'); if (!url) return;
  await loadFromUrl(url, { ext: q.get('ext') || '', name: q.get('name') || '', tab: q.get('tab') ? +q.get('tab') : undefined, frame: +(q.get('frame') || 0) });
}
$('#linkgo').onclick = () => { const u = $('#linkin').value.trim(); if (/^https?:\/\//i.test(u)) loadFromUrl(u); else status('Paste a direct http(s) link to a model file.', 'err'); };
$('#linkin').addEventListener('keydown', (e) => { if (e.key === 'Enter') $('#linkgo').click(); });

// ------------------------------------------------------------------ convert
const fmtsEl = $('#fmts');
for (const [k, f] of Object.entries(FORMATS)) {
  fmtsEl.insertAdjacentHTML('beforeend', `<label><input type="checkbox" value="${k}" ${k === 'glb' ? 'checked' : ''}><span>${f.label}</span></label>`);
}
$('#btn-export').onclick = async () => {
  if (!modelRoot) return status('Load a model first.', 'err');
  const formats = [...fmtsEl.querySelectorAll('input:checked')].map((i) => i.value);
  if (!formats.length) return status('Pick at least one format.', 'err');
  const opts = { units: $('#o-units').value, upAxis: $('#o-up').value, texFormat: $('#o-tf').value, embedTextures: $('#o-embed').checked };
  const btn = $('#btn-export'); btn.disabled = true; busy('Converting…'); await tick();
  try {
    const res = await exportFormats(modelRoot, formats, opts, modelName);
    const base = safeName(modelName.replace(/\.[^.]+$/, ''), 'model');
    const entries = Object.entries(res);
    if (entries.length === 1 && entries[0][1].length === 1 && !$('#o-zip').checked) {
      const f = entries[0][1][0]; save(f.data, f.name); status(`Saved ${f.name} (${fmtBytes(f.data.length)})`, 'ok');
    } else {
      const all = [];
      for (const [fmt, files] of entries) for (const f of files) all.push({ name: entries.length > 1 ? `${fmt}/${f.name}` : f.name, data: f.data });
      const z = zipFiles(all); save(z, base + '.zip', 'application/zip'); status(`Saved ${base}.zip (${all.length} files, ${fmtBytes(z.length)})`, 'ok');
    }
  } catch (e) { console.error(e); status('Export failed: ' + (e.message || e), 'err'); }
  btn.disabled = false; busy(null);
};

// ------------------------------------------------------------------ textures / upscale
const texList = $('#texlist');
let texEntries = [];
$('#u-sharp').oninput = (e) => ($('#u-sharp-v').textContent = e.target.value);
function refreshTextures() {
  texEntries = modelRoot ? collectTextures(modelRoot) : [];
  texList.innerHTML = '';
  if (!texEntries.length) texList.innerHTML = '<div class="hint">This model has no textures.</div>';
  for (const e of texEntries) {
    const row = document.createElement('div'); row.className = 'tex';
    const c = document.createElement('canvas'); c.width = c.height = 56;
    try { c.getContext('2d').drawImage(e.tex.image.data ? imageDataToCanvas(textureImageData(e.tex)) : e.tex.image, 0, 0, 56, 56); } catch {}
    const slots = [...e.slots].map((s) => SLOTS[s]).join(', ');
    const info = document.createElement('div');
    info.innerHTML = `<div class="n" title="${e.name}">${e.name}</div><div class="m">${e.w}×${e.h} · ${e.kind} · ${slots}</div>`;
    const b = document.createElement('button'); b.textContent = 'Upscale'; b.onclick = () => runUpscale([e]);
    row.append(c, info, b); texList.append(row); e.row = row; e.btn = b;
  }
  buildMapChips();
}
function upscaleOne(e, opt) {
  return new Promise((resolve, reject) => {
    const id = textureImageData(e.tex), w = id.width, h = id.height;
    const k = opt.keep ? opt.target / Math.max(w, h) : 1;
    let tw = opt.keep ? Math.round(w * k) : opt.target, th = opt.keep ? Math.round(h * k) : opt.target;
    if (opt.only && tw <= w && th <= h) return resolve(null);
    const wk = new Worker(asset('upscale-worker.js'));
    wk.onmessage = (m) => {
      const d = m.data;
      if (d.progress != null) opt.onProgress?.(d.progress);
      if (d.error) { wk.terminate(); reject(new Error(d.error)); }
      if (d.done) {
        wk.terminate();
        const out = new ImageData(new Uint8ClampedArray(d.buffer), d.width, d.height);
        const cv = newCanvas(d.width, d.height); cv.getContext('2d').putImageData(out, 0, 0);
        replaceTextureImage(e.tex, cv); resolve([d.width, d.height]);
      }
    };
    wk.onerror = (er) => { wk.terminate(); reject(new Error(er.message || 'worker error')); };
    wk.postMessage({ id: 1, width: w, height: h, buffer: id.data.buffer, targetW: tw, targetH: th, kind: e.kind === 'orm' || e.kind === 'data' ? 'data' : e.kind, sharpen: opt.sharpen }, [id.data.buffer]);
  });
}
async function runUpscale(list) {
  if (!modelRoot) return status('Load a model first.', 'err');
  const target = +$('#u-res').value;
  if (target >= 8192 && !confirm('8K textures need ~1 GB of RAM each while processing and make big files. Continue?')) return;
  const opt = { target, sharpen: +$('#u-sharp').value, keep: $('#u-keep').checked, only: $('#u-only').checked };
  $('#btn-up-all').disabled = true; let done = 0, skipped = 0;
  try {
    for (const e of list) {
      busy(`Upscaling ${e.name} (${done + skipped + 1}/${list.length})…`, 0);
      const r = await upscaleOne(e, { ...opt, onProgress: (p) => busy(`Upscaling ${e.name} (${done + skipped + 1}/${list.length})…`, p) });
      if (r) done++; else skipped++;
      await tick();
    }
    status(`Upscaled ${done} texture(s)` + (skipped ? `, skipped ${skipped} already ≥ target.` : '.') + ' Use Convert or Maps to export them.', 'ok');
  } catch (e) { console.error(e); status('Upscale failed: ' + (e.message || e) + '\nTry a lower target (browser canvas/memory limit).', 'err'); }
  busy(null); $('#btn-up-all').disabled = false; refreshTextures();
}
$('#btn-up-all').onclick = () => runUpscale(texEntries);

// ------------------------------------------------------------------ map export
const MAP_TYPES = ['basecolor', 'normal', 'roughness', 'metallic', 'ao', 'emissive', 'opacity', 'height'];
function buildMapChips() {
  const el = $('#mapsel'); if (el.childElementCount) return;
  el.innerHTML = MAP_TYPES.map((t) => `<label><input type="checkbox" value="${t}" checked><span>${t}</span></label>`).join('');
}
buildMapChips();
$('#btn-maps').onclick = async () => {
  if (!modelRoot) return status('Load a model first.', 'err');
  const want = new Set([...$('#mapsel').querySelectorAll('input:checked')].map((i) => i.value));
  const jpg = $('#m-fmt').value === 'jpg', dx = $('#m-nrm').value === 'dx', split = $('#m-split').checked, alpha = $('#m-alpha').checked;
  const out = {}; const done = new Set(); const dataCache = new Map(); let n = 0;
  const btn = $('#btn-maps'); btn.disabled = true;
  const entries = collectTextures(modelRoot); const entryOf = new Map(entries.map((e) => [e.tex, e]));
  const idOf = (t) => { if (!dataCache.has(t)) dataCache.set(t, textureImageData(t)); return dataCache.get(t); };
  const put = async (name, id, colorish) => {
    const asJpg = jpg && colorish;
    const c = imageDataToCanvas(asJpg ? dropAlpha(id) : id);
    const blob = await canvasToBlob(c, asJpg ? 'image/jpeg' : 'image/png', 0.95);
    out[name + (asJpg ? '.jpg' : '.png')] = [new Uint8Array(await blob.arrayBuffer()), { level: 0 }]; n++;
  };
  try {
    for (const m of matList(modelRoot)) {
      const mn = safeName(m.name);
      for (const [slot, type] of Object.entries(SLOTS)) {
        const t = m[slot]; if (!t?.image || !MAP_TYPES.includes(type)) continue;
        if (!want.has(type)) continue;
        const e = entryOf.get(t); busy(`Exporting ${mn}_${type}…`); await tick();
        const id = idOf(t);
        const key = (k) => { const kk = t.uuid + k; if (done.has(kk)) return false; done.add(kk); return true; };
        if (type === 'basecolor') {
          if (!key('base')) continue;
          const a = alpha && hasAlpha(id);
          await put(`${mn}_basecolor`, a ? dropAlpha(id) : id, true);
          if (a && want.has('opacity')) await put(`${mn}_opacity`, alphaToGray(id), false);
        } else if (type === 'normal') {
          if (key('n')) await put(`${mn}_normal${dx ? '_dx' : '_gl'}`, dx ? flipNormalGreen(id) : id, false);
        } else if (type === 'emissive') {
          if (key('e')) await put(`${mn}_emissive`, id, true);
        } else if (['roughness', 'metallic', 'ao', 'opacity', 'height'].includes(type)) {
          const ch = SLOT_CHANNEL[slot];
          const packed = (m.roughnessMap === t) + (m.metalnessMap === t) + (m.aoMap === t) > 1;
          if (split || !packed) { if (key('s' + slot)) await put(`${mn}_${type}`, ch != null ? extractChannel(id, ch) : id, false); }
          else if (key('packed')) await put(`${e?.name || mn + '_orm'}`, id, false);
        }
      }
    }
    if (!n) { status('No matching maps found in this model.', 'err'); }
    else { const z = zipSync(out); save(z, safeName(modelName.replace(/\.[^.]+$/, '')) + '_maps.zip', 'application/zip'); status(`Exported ${n} map(s).`, 'ok'); }
  } catch (e) { console.error(e); status('Map export failed: ' + (e.message || e), 'err'); }
  btn.disabled = false; busy(null);
};

// test hooks (used by automated checks)
window.__mg = { unzipSync, loadFiles, get root() { return modelRoot; }, exportFormats, collectTextures, runUpscale, THREE };
loadFromParams();
