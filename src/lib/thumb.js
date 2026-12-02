// Renders a small preview image of a 3D model (used for the popup overview).
import * as THREE from 'three';
import { RoomEnvironment } from 'three/examples/jsm/environments/RoomEnvironment.js';
import { loadModelFiles, extOf, PRIORITY } from './loadmodel.js';
import { sniffBytes, extFromUrl, filenameFromUrl } from './sniff.js';
import { fetchModel } from './transfer.js';

const SIZE = 168;
let R;
function setup() {
  if (R) return R;
  const canvas = document.createElement('canvas'); canvas.width = canvas.height = SIZE;
  const renderer = new THREE.WebGLRenderer({ canvas, antialias: true, preserveDrawingBuffer: true, alpha: false });
  renderer.setPixelRatio(1); renderer.setSize(SIZE, SIZE, false); renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.setClearColor(0x1b1e27, 1);
  const scene = new THREE.Scene(); scene.environment = new THREE.PMREMGenerator(renderer).fromScene(new RoomEnvironment(), 0.04).texture;
  const key = new THREE.DirectionalLight(0xffffff, 1.2); key.position.set(2, 3, 4); scene.add(key);
  const camera = new THREE.PerspectiveCamera(35, 1, 0.01, 1000);
  return (R = { renderer, scene, camera });
}
function disposeObj(o) {
  o.traverse((n) => { n.geometry?.dispose?.(); [].concat(n.material || []).forEach((m) => { for (const k in m) m[k]?.isTexture && m[k].dispose(); m.dispose?.(); }); });
}
export function renderObject(obj) {
  const { renderer, scene, camera } = setup();
  const box = new THREE.Box3().setFromObject(obj);
  if (box.isEmpty()) throw new Error('empty');
  obj.traverse((o) => { if (o.isMesh) o.frustumCulled = false; });
  scene.add(obj);
  const c = box.getCenter(new THREE.Vector3()), size = box.getSize(new THREE.Vector3());
  const rad = box.getBoundingSphere(new THREE.Sphere()).radius || 1;
  const dist = (rad / Math.sin(THREE.MathUtils.degToRad(camera.fov / 2))) * 1.02;
  camera.position.copy(c).add(new THREE.Vector3(0.85, 0.55, 1.2).normalize().multiplyScalar(dist));
  camera.near = dist / 100; camera.far = dist * 20; camera.lookAt(c); camera.updateProjectionMatrix();
  renderer.render(scene, camera);
  const url = renderer.domElement.toDataURL('image/jpeg', 0.82);
  scene.remove(obj); disposeObj(obj);
  return url;
}
// Download (or read from the tab), parse and render. Throws if it can't.
export async function thumbnailFor(item, { tabId, maxBytes = 80 * 1024 * 1024 } = {}) {
  if (item.size && item.size > maxBytes) throw new Error('too large');
  const blob = await fetchModel(item.url, { tabId, frameId: item.frameId || 0 });
  if (blob.size > maxBytes) throw new Error('too large');
  const head = new Uint8Array(await blob.slice(0, 512).arrayBuffer());
  let ext = (/^scene:/.test(item.url) ? 'glb' : sniffBytes(head) || item.ext || extFromUrl(item.url)).toLowerCase();
  if (!PRIORITY.includes(ext) || ext === 'usdz') throw new Error('unsupported preview type ' + ext);
  const name = filenameFromUrl(item.url, ext).replace(/\.[^.]*$/, '') + '.' + ext;
  const basePath = /^https?:/.test(item.url) ? item.url.slice(0, item.url.lastIndexOf('/') + 1) : '';
  const { obj } = await loadModelFiles([{ name, blob }], { basePath });
  await new Promise((r) => setTimeout(r, ext === 'obj' || ext === 'fbx' || ext === '3mf' ? 250 : 0)); // let async texture loads settle
  return renderObject(obj);
}

// ---- cache in chrome.storage.local (small JPEG data URLs, LRU-trimmed)
const keyOf = (u) => { try { if (/^https?:/.test(u)) { const x = new URL(u); return 'th:' + x.origin + x.pathname; } } catch {} return 'th:' + u; };
const MAX = 300;
export async function getCached(items) {
  const keys = items.map((i) => keyOf(i.url));
  const got = await chrome.storage.local.get(keys);
  return Object.fromEntries(items.map((i, n) => [i.url, got[keys[n]]]).filter(([, v]) => v));
}
export async function putCached(url, dataUrl) {
  const k = keyOf(url);
  const { thIndex = [] } = await chrome.storage.local.get('thIndex');
  const idx = thIndex.filter((x) => x !== k); idx.push(k);
  const drop = idx.length > MAX ? idx.splice(0, idx.length - MAX) : [];
  await chrome.storage.local.set({ [k]: dataUrl, thIndex: idx });
  if (drop.length) await chrome.storage.local.remove(drop);
}
