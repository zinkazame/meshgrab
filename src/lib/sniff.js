// Shared helpers for recognising 3D model files.
export const MODEL_EXTS = ['glb','gltf','obj','fbx','stl','3mf','usdz','ply','dae','3ds','drc','vrm'];
export const EXT_RE = new RegExp('\\.(' + MODEL_EXTS.join('|') + ')(?:$|[?#;])', 'i');
export const MODEL_MIME_RE = /^(model\/|application\/(x-)?(gltf|fbx|3mf|vnd\.ms-package\.3dmanufacturing))/i;

export function extFromUrl(url) {
  try {
    if (/^(blob|data):/i.test(url)) return '';
    const p = new URL(url).pathname;
    const m = p.match(/\.([a-z0-9]{2,5})$/i);
    return m ? m[1].toLowerCase() : '';
  } catch { return ''; }
}
export function extFromMime(ct = '') {
  ct = ct.toLowerCase();
  if (ct.includes('gltf-binary')) return 'glb';
  if (ct.includes('gltf')) return 'gltf';
  if (ct.includes('model/obj')) return 'obj';
  if (ct.includes('fbx')) return 'fbx';
  if (ct.includes('stl')) return 'stl';
  if (ct.includes('3mf') || ct.includes('3dmanufacturing')) return '3mf';
  if (ct.includes('usdz')) return 'usdz';
  return '';
}
export function filenameFromUrl(url, ext) {
  try {
    if (/^(blob|data):/i.test(url)) return 'model.' + (ext || 'bin');
    const u = new URL(url);
    let n = decodeURIComponent(u.pathname.split('/').pop() || '') || 'model';
    if (ext && !/\.[a-z0-9]{2,5}$/i.test(n)) n += '.' + ext;
    return n.replace(/[\\/:*?"<>|]+/g, '_');
  } catch { return 'model.' + (ext || 'bin'); }
}
// Look at the first bytes of a payload and return an extension or ''.
export function sniffBytes(u8) {
  const s = (a, b) => { let r = ''; for (let i = a; i < b && i < u8.length; i++) r += String.fromCharCode(u8[i]); return r; };
  if (s(0, 4) === 'glTF') return 'glb';
  if (s(0, 18) === 'Kaydara FBX Binary') return 'fbx';
  const head = s(0, 400);
  if (/^\s*solid[\s\S]*facet normal/.test(head)) return 'stl';
  if (/^\s*\{[\s\S]{0,300}"asset"[\s\S]{0,200}"version"/.test(head) || /^\s*\{[\s\S]{0,300}"version"[\s\S]{0,200}"asset"/.test(head)) return head.includes('"generator"') || head.includes('"asset"') ? 'gltf' : '';
  if (/^ply\r?\n/.test(head)) return 'ply';
  if (s(0, 5) === 'DRACO') return 'drc';
  if (/^\s*;\s*FBX/.test(head) || /^\s*; FBX/.test(head)) return 'fbx';
  return '';
}
export function fmtBytes(n) {
  if (!n && n !== 0) return '';
  const u = ['B','KB','MB','GB']; let i = 0;
  while (n >= 1024 && i < 3) { n /= 1024; i++; }
  return (i ? n.toFixed(1) : n) + ' ' + u[i];
}
