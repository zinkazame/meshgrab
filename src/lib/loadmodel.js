import * as THREE from 'three';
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

const isExt = typeof chrome !== 'undefined' && !!chrome.runtime?.getURL;
const asset = (p) => (isExt ? chrome.runtime.getURL(p) : p);
export const extOf = (n) => (n.match(/\.([a-z0-9]+)$/i)?.[1] || '').toLowerCase();
export const PRIORITY = ['glb', 'gltf', 'vrm', 'fbx', 'obj', 'stl', '3mf', 'ply', 'dae', '3ds', 'drc', 'usdz'];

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

// files: [{name, blob}] ; primary chosen by extension priority. basePath for network loads.
export async function loadModelFiles(files, { basePath = '' } = {}) {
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
  return { obj, ext, name: prim.name, bytes: nbytes };
}

