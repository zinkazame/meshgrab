import * as THREE from 'three';

export const SLOTS = {
  map: 'basecolor', normalMap: 'normal', roughnessMap: 'roughness', metalnessMap: 'metallic',
  aoMap: 'ao', emissiveMap: 'emissive', alphaMap: 'opacity', bumpMap: 'height',
  displacementMap: 'displacement', lightMap: 'lightmap', specularMap: 'specular',
  clearcoatMap: 'clearcoat', transmissionMap: 'transmission', sheenColorMap: 'sheen',
};
// Which of three.js's channels each slot reads
export const SLOT_CHANNEL = { roughnessMap: 1, metalnessMap: 2, aoMap: 0, alphaMap: 1, bumpMap: 0, displacementMap: 0 };

export function imgSize(tex) {
  const i = tex?.image;
  if (!i) return [0, 0];
  return [i.naturalWidth || i.videoWidth || i.width || 0, i.naturalHeight || i.videoHeight || i.height || 0];
}
export function matList(root) {
  const set = new Set();
  root.traverse((o) => { if (o.isMesh || o.isPoints || o.isLine) [].concat(o.material || []).forEach((m) => m && set.add(m)); });
  return [...set];
}
export function safeName(s, fb = 'material') {
  return (String(s || fb).trim().replace(/[^\w\-. ]+/g, '_').replace(/\s+/g, '_') || fb).slice(0, 60);
}

// Unique textures in the model with the slots that use them.
export function collectTextures(root) {
  const byTex = new Map(); let n = 0;
  for (const m of matList(root)) {
    for (const slot of Object.keys(SLOTS)) {
      const t = m[slot];
      if (!t || !t.image) continue;
      let e = byTex.get(t);
      if (!e) { e = { tex: t, uses: [], id: ++n }; byTex.set(t, e); }
      e.uses.push({ material: m, slot });
    }
  }
  const out = [...byTex.values()];
  for (const e of out) {
    const slots = new Set(e.uses.map((u) => u.slot));
    e.slots = slots;
    e.kind = slots.has('normalMap') ? 'normal'
      : (slots.has('roughnessMap') || slots.has('metalnessMap') || slots.has('aoMap')) ? 'orm'
      : (slots.has('map') || slots.has('emissiveMap')) ? 'color' : 'data';
    const [w, h] = imgSize(e.tex); e.w = w; e.h = h;
    const mn = e.uses[0].material.name || 'material';
    const label = e.kind === 'orm' ? ormLabel(slots) : SLOTS[[...slots][0]];
    e.name = safeName(mn) + '_' + label;
  }
  // de-duplicate names
  const used = new Map();
  for (const e of out) { const c = used.get(e.name) || 0; used.set(e.name, c + 1); if (c) e.name += '_' + (c + 1); }
  return out;
}
function ormLabel(slots) {
  const a = slots.has('aoMap'), r = slots.has('roughnessMap'), m = slots.has('metalnessMap');
  if (a && r && m) return 'orm';
  if (r && m) return 'rm';
  return [a && 'ao', r && 'roughness', m && 'metallic'].filter(Boolean).join('_');
}

export function newCanvas(w, h) {
  if (typeof OffscreenCanvas !== 'undefined') return new OffscreenCanvas(w, h);
  const c = document.createElement('canvas'); c.width = w; c.height = h; return c;
}
// Texture -> RGBA ImageData (as stored: orientation is "upright" for every loader we use)
export function textureImageData(tex) {
  const img = tex.image;
  const [w, h] = imgSize(tex);
  if (img && img.data && img.width) { // DataTexture
    const d = new Uint8ClampedArray(w * h * 4);
    const ch = img.data.length / (w * h);
    for (let i = 0; i < w * h; i++) for (let k = 0; k < 4; k++) d[i * 4 + k] = k < ch ? img.data[i * ch + k] : 255;
    return new ImageData(d, w, h);
  }
  const c = newCanvas(w, h);
  const ctx = c.getContext('2d', { willReadFrequently: true });
  ctx.drawImage(img, 0, 0);
  return ctx.getImageData(0, 0, w, h);
}
export function imageDataToCanvas(id) {
  const c = newCanvas(id.width, id.height);
  c.getContext('2d').putImageData(id, 0, 0);
  return c;
}
export async function canvasToBlob(c, type = 'image/png', q = 0.92) {
  if (c.convertToBlob) return c.convertToBlob({ type, quality: q });
  return new Promise((res) => c.toBlob(res, type, q));
}
export async function textureToBlob(tex, type = 'image/png', q = 0.92) {
  const id = textureImageData(tex);
  let src = imageDataToCanvas(id);
  if (type === 'image/jpeg') { // flatten alpha on white
    const c2 = newCanvas(id.width, id.height), x = c2.getContext('2d');
    x.fillStyle = '#fff'; x.fillRect(0, 0, id.width, id.height); x.drawImage(src, 0, 0); src = c2;
  }
  return canvasToBlob(src, type, q);
}
export function hasAlpha(id) {
  const d = id.data; for (let i = 3; i < d.length; i += 4 * 17) if (d[i] < 250) return true; return false;
}
// Single channel -> grayscale ImageData
export function extractChannel(id, ch) {
  const out = new Uint8ClampedArray(id.data.length), s = id.data;
  for (let i = 0; i < s.length; i += 4) { const v = s[i + ch]; out[i] = out[i + 1] = out[i + 2] = v; out[i + 3] = 255; }
  return new ImageData(out, id.width, id.height);
}
export function flipNormalGreen(id) {
  const d = new Uint8ClampedArray(id.data); for (let i = 1; i < d.length; i += 4) d[i] = 255 - d[i];
  return new ImageData(d, id.width, id.height);
}
export function dropAlpha(id) {
  const d = new Uint8ClampedArray(id.data); for (let i = 3; i < d.length; i += 4) d[i] = 255; return new ImageData(d, id.width, id.height);
}
export function alphaToGray(id) { return extractChannel(id, 3); }
// Rebuild texture image so three.js re-uploads it
export function replaceTextureImage(tex, canvas) {
  tex.image = canvas;
  tex.generateMipmaps = true; tex.minFilter = THREE.LinearMipmapLinearFilter; tex.magFilter = THREE.LinearFilter;
  tex.needsUpdate = true;
  if (tex.source) tex.source.needsUpdate = true;
}
