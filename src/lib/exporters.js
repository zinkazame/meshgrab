import * as THREE from 'three';
import { zipSync, strToU8 } from 'fflate';
import { GLTFExporter } from 'three/examples/jsm/exporters/GLTFExporter.js';
import { collectTextures, matList, safeName, textureToBlob, SLOTS } from './textures.js';

const UNIT = { m: 1, cm: 100, mm: 1000 };
export const FORMATS = {
  glb: { label: 'GLB', ext: 'glb' }, gltf: { label: 'glTF (embedded)', ext: 'gltf' },
  obj: { label: 'OBJ + MTL', ext: 'obj' }, fbx: { label: 'FBX (binary)', ext: 'fbx' },
  stl: { label: 'STL (binary)', ext: 'stl' }, '3mf': { label: '3MF', ext: '3mf' },
};
const num = (v) => String(+v.toFixed(6));

// ---------------------------------------------------------------- flatten
// Bake world transforms; split by material; return plain typed arrays.
export function flatten(root, { units = 'm', upAxis = 'Y' } = {}) {
  root.updateMatrixWorld(true);
  const s = UNIT[units] || 1;
  const parts = [];
  const nm = new THREE.Matrix3(), v = new THREE.Vector3();
  root.traverse((o) => {
    if (!o.isMesh || !o.geometry?.attributes?.position || o.visible === false) return;
    const g = o.geometry;
    if (!g.attributes.normal) g.computeVertexNormals();
    const P = g.attributes.position, N = g.attributes.normal, U = g.attributes.uv;
    const mats = Array.isArray(o.material) ? o.material : [o.material];
    const total = g.index ? g.index.count : P.count;
    const groups = Array.isArray(o.material) && g.groups.length ? g.groups : [{ start: 0, count: total, materialIndex: 0 }];
    const M = o.matrixWorld; nm.getNormalMatrix(M);
    const flip = M.determinant() < 0;
    for (const grp of groups) {
      const mat = mats[grp.materialIndex] || mats[0];
      const start = grp.start, count = Math.min(grp.count, total - start);
      if (count < 3) continue;
      const remap = new Int32Array(P.count).fill(-1);
      let nv = 0; const order = [];
      const idx = new Uint32Array(count);
      for (let i = 0; i < count; i++) {
        const vi = g.index ? g.index.getX(start + i) : start + i;
        if (remap[vi] < 0) { remap[vi] = nv++; order.push(vi); }
        idx[i] = remap[vi];
      }
      if (flip) for (let i = 0; i < count; i += 3) { const t = idx[i + 1]; idx[i + 1] = idx[i + 2]; idx[i + 2] = t; }
      const pos = new Float32Array(nv * 3), nrm = new Float32Array(nv * 3), uv = U ? new Float32Array(nv * 2) : null;
      const baseTex = mat?.map || mat?.emissiveMap || mat?.normalMap;
      const flipV = !!(U && baseTex && baseTex.flipY === false);
      for (let k = 0; k < nv; k++) {
        const vi = order[k];
        v.fromBufferAttribute(P, vi).applyMatrix4(M).multiplyScalar(s);
        let x = v.x, y = v.y, z = v.z;
        if (upAxis === 'Z') { const t = y; y = -z; z = t; }
        pos[k * 3] = x; pos[k * 3 + 1] = y; pos[k * 3 + 2] = z;
        v.fromBufferAttribute(N, vi).applyMatrix3(nm).normalize();
        if (flip) v.negate();
        x = v.x; y = v.y; z = v.z;
        if (upAxis === 'Z') { const t = y; y = -z; z = t; }
        nrm[k * 3] = x; nrm[k * 3 + 1] = y; nrm[k * 3 + 2] = z;
        if (uv) { uv[k * 2] = U.getX(vi); uv[k * 2 + 1] = flipV ? 1 - U.getY(vi) : U.getY(vi); }
      }
      parts.push({ name: safeName(o.name || 'mesh', 'mesh'), pos, nrm, uv, idx, mat });
    }
  });
  return parts;
}

function matInfo(m) {
  const c = new THREE.Color(1, 1, 1);
  if (m?.color) m.color.getRGB(c, THREE.SRGBColorSpace);
  const e = new THREE.Color(0, 0, 0);
  if (m?.emissive) m.emissive.getRGB(e, THREE.SRGBColorSpace);
  return { name: safeName(m?.name, 'material'), color: [c.r, c.g, c.b], emissive: [e.r, e.g, e.b],
    opacity: m?.transparent || m?.opacity < 1 ? (m.opacity ?? 1) : 1, rough: m?.roughness ?? 0.5, metal: m?.metalness ?? 0 };
}

// Texture files shared by every non-GLB exporter
async function buildTextureFiles(root, { texFormat = 'png' } = {}) {
  const list = collectTextures(root);
  const files = new Map(); // Texture -> {name, bytes, mime}
  for (const e of list) {
    const jpg = texFormat === 'jpg' && (e.kind === 'color');
    const blob = await textureToBlob(e.tex, jpg ? 'image/jpeg' : 'image/png', 0.95);
    files.set(e.tex, { name: e.name + (jpg ? '.jpg' : '.png'), bytes: new Uint8Array(await blob.arrayBuffer()), mime: jpg ? 'image/jpeg' : 'image/png' });
  }
  return files;
}

// ------------------------------------------------------------------- GLB / glTF
export async function exportGLTF(root, binary) {
  const ex = new GLTFExporter();
  const res = await ex.parseAsync(root, { binary, maxTextureSize: Infinity, onlyVisible: true, includeCustomExtensions: false });
  if (binary) return [{ name: 'model.glb', data: new Uint8Array(res) }];
  return [{ name: 'model.gltf', data: strToU8(JSON.stringify(res)) }];
}

// ------------------------------------------------------------------- OBJ
export async function exportOBJ(root, opts, baseName = 'model') {
  const parts = flatten(root, opts);
  const tex = await buildTextureFiles(root, opts);
  const out = [`# MeshGrab OBJ\nmtllib ${baseName}.mtl\n`];
  const mtl = ['# MeshGrab MTL'];
  const mnames = new Map(); let vo = 1, to = 1, no = 1;
  for (const p of parts) {
    const mi = matInfo(p.mat);
    if (!mnames.has(p.mat)) {
      let name = mi.name, i = 1; while ([...mnames.values()].includes(name)) name = mi.name + '_' + ++i;
      mnames.set(p.mat, name);
      const m = p.mat || {};
      mtl.push(`newmtl ${name}`, `Kd ${mi.color.map(num).join(' ')}`, 'Ka 0 0 0', 'Ks 0.04 0.04 0.04', `Ke ${mi.emissive.map(num).join(' ')}`,
        `d ${num(mi.opacity)}`, `Pr ${num(mi.rough)}`, `Pm ${num(mi.metal)}`, 'illum 2');
      const add = (key, slot) => { const t = m[slot]; if (t && tex.has(t)) mtl.push(`${key} textures/${tex.get(t).name}`); };
      add('map_Kd', 'map'); add('norm', 'normalMap'); add('map_Ke', 'emissiveMap'); add('map_Pr', 'roughnessMap');
      add('map_Pm', 'metalnessMap'); add('map_d', 'alphaMap'); add('map_Ka', 'aoMap'); add('bump', 'bumpMap');
      mtl.push('');
    }
    out.push(`o ${p.name}\nusemtl ${mnames.get(p.mat)}\n`);
    const n = p.pos.length / 3; const L = [];
    for (let i = 0; i < n; i++) L.push(`v ${num(p.pos[i * 3])} ${num(p.pos[i * 3 + 1])} ${num(p.pos[i * 3 + 2])}`);
    if (p.uv) for (let i = 0; i < n; i++) L.push(`vt ${num(p.uv[i * 2])} ${num(p.uv[i * 2 + 1])}`);
    for (let i = 0; i < n; i++) L.push(`vn ${num(p.nrm[i * 3])} ${num(p.nrm[i * 3 + 1])} ${num(p.nrm[i * 3 + 2])}`);
    for (let i = 0; i < p.idx.length; i += 3) {
      const f = [0, 1, 2].map((k) => { const a = p.idx[i + k]; return p.uv ? `${vo + a}/${to + a}/${no + a}` : `${vo + a}//${no + a}`; });
      L.push('f ' + f.join(' '));
    }
    out.push(L.join('\n') + '\n');
    vo += n; if (p.uv) to += n; no += n;
  }
  const files = [{ name: baseName + '.obj', data: strToU8(out.join('\n')) }, { name: baseName + '.mtl', data: strToU8(mtl.join('\n')) }];
  for (const f of tex.values()) files.push({ name: 'textures/' + f.name, data: f.bytes });
  return files;
}

// ------------------------------------------------------------------- STL
export async function exportSTL(root, opts, baseName = 'model') {
  const parts = flatten(root, opts);
  let tris = 0; for (const p of parts) tris += p.idx.length / 3;
  const buf = new ArrayBuffer(84 + tris * 50), dv = new DataView(buf);
  const hdr = strToU8('MeshGrab binary STL'); new Uint8Array(buf).set(hdr, 0);
  dv.setUint32(80, tris, true);
  let o = 84; const a = new THREE.Vector3(), b = new THREE.Vector3(), c = new THREE.Vector3();
  for (const p of parts) for (let i = 0; i < p.idx.length; i += 3) {
    a.fromArray(p.pos, p.idx[i] * 3); b.fromArray(p.pos, p.idx[i + 1] * 3); c.fromArray(p.pos, p.idx[i + 2] * 3);
    const n = b.clone().sub(a).cross(c.clone().sub(a)).normalize();
    for (const q of [n, a, b, c]) { dv.setFloat32(o, q.x || 0, true); dv.setFloat32(o + 4, q.y || 0, true); dv.setFloat32(o + 8, q.z || 0, true); o += 12; }
    o += 2;
  }
  return [{ name: baseName + '.stl', data: new Uint8Array(buf) }];
}

// ------------------------------------------------------------------- 3MF
export async function export3MF(root, opts, baseName = 'model') {
  const parts = flatten(root, opts);
  const tex = await buildTextureFiles(root, opts);
  const unit = { m: 'meter', cm: 'centimeter', mm: 'millimeter' }[opts.units] || 'meter';
  const hex = (c, a = 1) => '#' + [...c, a].map((x) => Math.round(Math.min(1, Math.max(0, x)) * 255).toString(16).padStart(2, '0')).join('').toUpperCase();
  let id = 0; const res = []; const objs = []; const texIds = new Map(); const texFilesOut = [];
  const baseMats = []; const baseIdx = new Map();
  for (const p of parts) { if (!baseIdx.has(p.mat)) { baseIdx.set(p.mat, baseMats.length); baseMats.push(matInfo(p.mat)); } }
  const baseId = ++id;
  res.push(`<basematerials id="${baseId}">${baseMats.map((m) => `<base name="${m.name}" displaycolor="${hex(m.color, m.opacity)}"/>`).join('')}</basematerials>`);
  let usesTex = false;
  for (const p of parts) {
    const t = p.mat?.map && tex.get(p.mat.map);
    let attrs = '', objAttr = `pid="${baseId}" pindex="${baseIdx.get(p.mat)}"`;
    let grp = null;
    if (t && p.uv) {
      usesTex = true;
      if (!texIds.has(p.mat.map)) {
        const tid = ++id; texIds.set(p.mat.map, tid);
        res.push(`<m:texture2d id="${tid}" path="/3D/Texture/${t.name}" contenttype="${t.mime}" tilestyleu="wrap" tilestylev="wrap"/>`);
        texFilesOut.push(t);
      }
      const gid = ++id; grp = gid;
      const n = p.pos.length / 3; const co = [];
      for (let i = 0; i < n; i++) co.push(`<m:tex2coord u="${num(p.uv[i * 2])}" v="${num(p.uv[i * 2 + 1])}"/>`);
      res.push(`<m:texture2dgroup id="${gid}" texid="${texIds.get(p.mat.map)}">${co.join('')}</m:texture2dgroup>`);
      objAttr = `pid="${gid}" pindex="0"`;
    }
    const V = []; for (let i = 0; i < p.pos.length; i += 3) V.push(`<vertex x="${num(p.pos[i])}" y="${num(p.pos[i + 1])}" z="${num(p.pos[i + 2])}"/>`);
    const T = []; for (let i = 0; i < p.idx.length; i += 3) {
      const a = p.idx[i], b = p.idx[i + 1], c = p.idx[i + 2];
      T.push(grp ? `<triangle v1="${a}" v2="${b}" v3="${c}" pid="${grp}" p1="${a}" p2="${b}" p3="${c}"/>` : `<triangle v1="${a}" v2="${b}" v3="${c}"/>`);
    }
    const oid = ++id; objs.push(oid);
    res.push(`<object id="${oid}" type="model" name="${p.name}" ${objAttr}><mesh><vertices>${V.join('')}</vertices><triangles>${T.join('')}</triangles></mesh></object>`);
  }
  const model = `<?xml version="1.0" encoding="UTF-8"?>\n<model unit="${unit}" xml:lang="en-US" xmlns="http://schemas.microsoft.com/3dmanufacturing/core/2015/02" xmlns:m="http://schemas.microsoft.com/3dmanufacturing/material/2015/02"${usesTex ? ' requiredextensions="m"' : ''}><metadata name="Application">MeshGrab</metadata><resources>${res.join('')}</resources><build>${objs.map((o) => `<item objectid="${o}"/>`).join('')}</build></model>`;
  const files = {
    '[Content_Types].xml': strToU8('<?xml version="1.0" encoding="UTF-8"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="model" ContentType="application/vnd.ms-package.3dmanufacturing-3dmodel+xml"/><Default Extension="png" ContentType="image/png"/><Default Extension="jpg" ContentType="image/jpeg"/></Types>'),
    '_rels/.rels': strToU8('<?xml version="1.0" encoding="UTF-8"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Target="/3D/3dmodel.model" Id="rel0" Type="http://schemas.microsoft.com/3dmanufacturing/2013/01/3dmodel"/></Relationships>'),
    '3D/3dmodel.model': strToU8(model),
  };
  if (texFilesOut.length) {
    files['3D/_rels/3dmodel.model.rels'] = strToU8('<?xml version="1.0" encoding="UTF-8"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">' +
      texFilesOut.map((t, i) => `<Relationship Target="/3D/Texture/${t.name}" Id="tex${i}" Type="http://schemas.microsoft.com/3dmanufacturing/2013/01/3dtexture"/>`).join('') + '</Relationships>');
    for (const t of texFilesOut) files['3D/Texture/' + t.name] = [t.bytes, { level: 0 }];
  }
  return [{ name: baseName + '.3mf', data: zipSync(files, { level: 6 }) }];
}

// ------------------------------------------------------------------- FBX (binary 7.4)
class BW {
  constructor() { this.b = new Uint8Array(1 << 20); this.dv = new DataView(this.b.buffer); this.p = 0; }
  need(n) { if (this.p + n > this.b.length) { let l = this.b.length * 2; while (l < this.p + n) l *= 2; const nb = new Uint8Array(l); nb.set(this.b); this.b = nb; this.dv = new DataView(nb.buffer); } }
  u8(v) { this.need(1); this.b[this.p++] = v; }
  u32(v) { this.need(4); this.dv.setUint32(this.p, v, true); this.p += 4; }
  i16(v) { this.need(2); this.dv.setInt16(this.p, v, true); this.p += 2; }
  i32(v) { this.need(4); this.dv.setInt32(this.p, v, true); this.p += 4; }
  i64(v) { this.need(8); this.dv.setBigInt64(this.p, BigInt(v), true); this.p += 8; }
  f64(v) { this.need(8); this.dv.setFloat64(this.p, v, true); this.p += 8; }
  bytes(u8) { this.need(u8.length); this.b.set(u8, this.p); this.p += u8.length; }
  zeros(n) { this.need(n); this.p += n; }
  patch32(at, v) { this.dv.setUint32(at, v, true); }
  result() { return this.b.slice(0, this.p); }
}
const I = (v) => ({ t: 'I', v }), L = (v) => ({ t: 'L', v }), D = (v) => ({ t: 'D', v }), S = (v) => ({ t: 'S', v }), C = (v) => ({ t: 'C', v }), R = (v) => ({ t: 'R', v });
const Ad = (v) => ({ t: 'd', v }), Ai = (v) => ({ t: 'i', v });
const N = (name, props = [], children = []) => ({ name, props, children });
const P70 = (rows) => N('Properties70', [], rows.map((r) => N('P', [S(r[0]), S(r[1]), S(r[2]), S(r[3]), ...r.slice(4)])));
const enc = new TextEncoder();

function writeProp(w, p) {
  switch (p.t) {
    case 'I': w.u8(73); w.i32(p.v); break;
    case 'L': w.u8(76); w.i64(p.v); break;
    case 'D': w.u8(68); w.f64(p.v); break;
    case 'C': w.u8(67); w.u8(p.v ? 1 : 0); break;
    case 'S': { const s = typeof p.v === 'string' ? enc.encode(p.v) : p.v; w.u8(83); w.u32(s.length); w.bytes(s); break; }
    case 'R': w.u8(82); w.u32(p.v.length); w.bytes(p.v); break;
    case 'd': { w.u8(100); w.u32(p.v.length); w.u32(0); w.u32(p.v.length * 8); w.need(p.v.length * 8); for (let i = 0; i < p.v.length; i++) { w.dv.setFloat64(w.p, p.v[i], true); w.p += 8; } break; }
    case 'i': { w.u8(105); w.u32(p.v.length); w.u32(0); w.u32(p.v.length * 4); w.need(p.v.length * 4); for (let i = 0; i < p.v.length; i++) { w.dv.setInt32(w.p, p.v[i], true); w.p += 4; } break; }
  }
}
function writeNode(w, n) {
  const start = w.p; w.u32(0); w.u32(n.props.length); w.u32(0);
  const nm = enc.encode(n.name); w.u8(nm.length); w.bytes(nm);
  const ps = w.p; for (const p of n.props) writeProp(w, p);
  w.patch32(start + 8, w.p - ps);
  if (n.children.length) { for (const c of n.children) writeNode(w, c); w.zeros(13); }
  w.patch32(start, w.p);
}

export async function exportFBX(root, opts, baseName = 'model') {
  const parts = flatten(root, opts);
  const tex = await buildTextureFiles(root, opts);
  let nid = 100000; const nextId = () => ++nid;
  const objs = [], conns = [];
  const matIds = new Map(), texIds = new Map();
  const cnt = { Model: 0, Geometry: 0, Material: 0, Texture: 0, Video: 0 };
  const nameOf = (n, cls) => S(enc.encode(n + '\x00\x01' + cls));

  for (const p of parts) {
    const gid = nextId(), mid = nextId();
    const nv = p.pos.length / 3, ni = p.idx.length;
    const verts = Array.from(p.pos, (x) => x);
    const pvi = new Array(ni); for (let i = 0; i < ni; i += 3) { pvi[i] = p.idx[i]; pvi[i + 1] = p.idx[i + 1]; pvi[i + 2] = -(p.idx[i + 2] + 1); }
    const normals = new Array(ni * 3); for (let i = 0; i < ni; i++) { const a = p.idx[i]; normals[i * 3] = p.nrm[a * 3]; normals[i * 3 + 1] = p.nrm[a * 3 + 1]; normals[i * 3 + 2] = p.nrm[a * 3 + 2]; }
    const layers = [N('LayerElement', [], [N('Type', [S('LayerElementNormal')]), N('TypedIndex', [I(0)])]),
      N('LayerElement', [], [N('Type', [S('LayerElementMaterial')]), N('TypedIndex', [I(0)])])];
    const gch = [N('GeometryVersion', [I(124)]), N('Vertices', [Ad(verts)]), N('PolygonVertexIndex', [Ai(pvi)]),
      N('LayerElementNormal', [I(0)], [N('Version', [I(101)]), N('Name', [S('')]), N('MappingInformationType', [S('ByPolygonVertex')]), N('ReferenceInformationType', [S('Direct')]), N('Normals', [Ad(normals)])])];
    if (p.uv) {
      gch.push(N('LayerElementUV', [I(0)], [N('Version', [I(101)]), N('Name', [S('UVMap')]), N('MappingInformationType', [S('ByPolygonVertex')]), N('ReferenceInformationType', [S('IndexToDirect')]), N('UV', [Ad(Array.from(p.uv))]), N('UVIndex', [Ai(Array.from(p.idx))])]));
      layers.splice(1, 0, N('LayerElement', [], [N('Type', [S('LayerElementUV')]), N('TypedIndex', [I(0)])]));
    }
    gch.push(N('LayerElementMaterial', [I(0)], [N('Version', [I(101)]), N('Name', [S('')]), N('MappingInformationType', [S('AllSame')]), N('ReferenceInformationType', [S('IndexToDirect')]), N('Materials', [Ai([0])])]));
    gch.push(N('Layer', [I(0)], [N('Version', [I(100)]), ...layers]));
    objs.push(N('Geometry', [L(gid), nameOf(p.name, 'Geometry'), S('Mesh')], gch)); cnt.Geometry++;
    objs.push(N('Model', [L(mid), nameOf(p.name, 'Model'), S('Mesh')], [N('Version', [I(232)]),
      P70([['Lcl Translation', 'Lcl Translation', '', 'A', D(0), D(0), D(0)], ['Lcl Rotation', 'Lcl Rotation', '', 'A', D(0), D(0), D(0)], ['Lcl Scaling', 'Lcl Scaling', '', 'A', D(1), D(1), D(1)]]),
      N('Shading', [C(1)]), N('Culling', [S('CullingOff')])])); cnt.Model++;
    conns.push(['OO', mid, 0], ['OO', gid, mid]);

    // material
    if (!matIds.has(p.mat)) {
      const id = nextId(); matIds.set(p.mat, id); const mi = matInfo(p.mat);
      objs.push(N('Material', [L(id), nameOf(mi.name, 'Material'), S('')], [N('Version', [I(102)]), N('ShadingModel', [S('phong')]), N('MultiLayer', [I(0)]),
        P70([['DiffuseColor', 'Color', '', 'A', ...mi.color.map(D)], ['EmissiveColor', 'Color', '', 'A', ...mi.emissive.map(D)], ['Opacity', 'double', 'Number', '', D(mi.opacity)],
          ['Shininess', 'double', 'Number', '', D(Math.max(1, (1 - mi.rough) * 100))], ['SpecularColor', 'Color', '', 'A', D(0.04), D(0.04), D(0.04)]])])); cnt.Material++;
      const link = (slot, prop) => {
        const t = p.mat?.[slot]; if (!t || !tex.has(t)) return;
        if (!texIds.has(t)) {
          const f = tex.get(t), tid = nextId(), vid = nextId(); texIds.set(t, tid);
          objs.push(N('Video', [L(vid), nameOf(f.name, 'Video'), S('Clip')], [N('Type', [S('Clip')]), P70([['Path', 'KString', 'XRefUrl', '', S('textures/' + f.name)]]), N('UseMipMap', [I(0)]), N('Filename', [S('textures/' + f.name)]), N('RelativeFilename', [S('textures/' + f.name)]), N('Content', [R(opts.embedTextures === false ? new Uint8Array(0) : f.bytes)])])); cnt.Video++;
          objs.push(N('Texture', [L(tid), nameOf(f.name, 'Texture'), S('')], [N('Type', [S('TextureVideoClip')]), N('Version', [I(202)]), N('TextureName', [nameOf(f.name, 'Texture')]), N('Media', [nameOf(f.name, 'Video')]),
            N('FileName', [S('textures/' + f.name)]), N('RelativeFilename', [S('textures/' + f.name)]), N('ModelUVTranslation', [D(0), D(0)]), N('ModelUVScaling', [D(1), D(1)]), N('Texture_Alpha_Source', [S('None')]), N('Cropping', [I(0), I(0), I(0), I(0)])])); cnt.Texture++;
          conns.push(['OO', vid, tid]);
        }
        conns.push(['OP', texIds.get(t), id, prop]);
      };
      link('map', 'DiffuseColor'); link('normalMap', 'NormalMap'); link('emissiveMap', 'EmissiveColor'); link('bumpMap', 'Bump');
    }
    conns.push(['OO', matIds.get(p.mat), mid]);
  }

  const fs = { m: 100, cm: 1, mm: 0.1 }[opts.units] ?? 100;
  const up = opts.upAxis === 'Z';
  const top = [
    N('FBXHeaderExtension', [], [N('FBXHeaderVersion', [I(1003)]), N('FBXVersion', [I(7400)]), N('Creator', [S('MeshGrab 1.0')])]),
    N('GlobalSettings', [], [N('Version', [I(1000)]), P70([
      ['UpAxis', 'int', 'Integer', '', I(up ? 2 : 1)], ['UpAxisSign', 'int', 'Integer', '', I(1)], ['FrontAxis', 'int', 'Integer', '', I(up ? 1 : 2)], ['FrontAxisSign', 'int', 'Integer', '', I(up ? -1 : 1)],
      ['CoordAxis', 'int', 'Integer', '', I(0)], ['CoordAxisSign', 'int', 'Integer', '', I(1)], ['UnitScaleFactor', 'double', 'Number', '', D(fs)], ['OriginalUnitScaleFactor', 'double', 'Number', '', D(fs)]])]),
    N('Documents', [], [N('Count', [I(1)]), N('Document', [L(1000001), S(''), S('Scene')], [P70([['SourceObject', 'object', '', '']]), N('RootNode', [L(0)])])]),
    N('References'),
    N('Definitions', [], [N('Version', [I(100)]), N('Count', [I(1 + Object.values(cnt).reduce((a, b) => a + b, 0))]),
      N('ObjectType', [S('GlobalSettings')], [N('Count', [I(1)])]),
      ...Object.entries(cnt).filter(([, c]) => c).map(([k, c]) => N('ObjectType', [S(k)], [N('Count', [I(c)])]))]),
    N('Objects', [], objs),
    N('Connections', [], conns.map((c) => N('C', [S(c[0]), L(c[1]), L(c[2]), ...(c[3] ? [S(c[3])] : [])]))),
  ];
  const w = new BW();
  w.bytes(enc.encode('Kaydara FBX Binary  ')); w.u8(0); w.u8(0x1a); w.u8(0); w.u32(7400);
  for (const n of top) writeNode(w, n);
  // alignment shim so the footer lands on a 16-byte boundary (some readers are strict)
  const k = (((-(w.p + 56)) % 16) + 16) % 16;
  writeNode(w, N('Takes', [S('x'.repeat(k))]));
  w.zeros(13);
  w.bytes(Uint8Array.from([0xfa, 0xbc, 0xab, 0x09, 0xd0, 0xc8, 0xd4, 0x66, 0xb1, 0x76, 0xfb, 0x83, 0x1c, 0xf7, 0x26, 0x7e]));
  w.zeros(4);
  w.zeros((16 - (w.p % 16)) % 16);
  w.u32(7400); w.zeros(120);
  w.bytes(Uint8Array.from([0xf8, 0x5a, 0x8c, 0x6a, 0xde, 0xf5, 0xd9, 0x7e, 0xec, 0xe9, 0x0c, 0xe3, 0x75, 0x8f, 0x29, 0x0b]));
  const files = [{ name: baseName + '.fbx', data: w.result() }];
  if (opts.embedTextures === false) for (const f of tex.values()) files.push({ name: 'textures/' + f.name, data: f.bytes });
  return files;
}

// ------------------------------------------------------------------- orchestration
export async function exportFormats(root, formats, opts, baseName) {
  const base = safeName(baseName.replace(/\.[^.]+$/, ''), 'model');
  const results = {};
  for (const f of formats) {
    let files;
    if (f === 'glb') files = await exportGLTF(root, true);
    else if (f === 'gltf') files = await exportGLTF(root, false);
    else if (f === 'obj') files = await exportOBJ(root, opts, base);
    else if (f === 'fbx') files = await exportFBX(root, opts, base);
    else if (f === 'stl') files = await exportSTL(root, opts, base);
    else if (f === '3mf') files = await export3MF(root, opts, base);
    if (files.length === 1 && files[0].name.startsWith('model.')) files[0].name = base + files[0].name.slice(5);
    results[f] = files;
  }
  return results;
}
export function zipFiles(entries) { // [{name, data}]
  const o = {};
  for (const e of entries) o[e.name] = /\.(png|jpe?g|glb|3mf)$/i.test(e.name) ? [e.data, { level: 0 }] : e.data;
  return zipSync(o, { level: 6 });
}
