// Runs in the page's own JS world: sees fetch/XHR/Blob traffic that the
// network layer can't label (extension-less URLs, blob: URLs, etc.).
import { sniffBytes } from './lib/sniff.js';
import { harvest } from './lib/harvest.js';
(() => {
  if (window.__meshgrabHooked) return;
  window.__meshgrabHooked = true;
  const seen = new Set();
  const sig = new Map();
  const report = (item) => {
    const k = item.url, s2 = (item.label || '') + '|' + (item.thumb || '');
    if (seen.has(k) && sig.get(k) === s2) return; seen.add(k); sig.set(k, s2);
    window.postMessage({ __meshgrab: 1, kind: 'found', item }, '*');
  };
  const harvestJson = (data, base) => { try { for (const it of harvest(data, base)) report({ ...it, source: 'api' }); } catch {} };
  const parseJsonText = (t, base) => { if (!t || t.length > 12e6 || !/^\s*[\[{]/.test(t)) return; try { harvestJson(JSON.parse(t), base); } catch {} };
  const abs = (u) => { try { return new URL(u, location.href).href; } catch { return String(u); } };
  const looksBinary = (ct) => !ct || /octet-stream|binary|model\/|text\/plain|json|x-/i.test(ct);

  const origFetch = window.fetch;
  window.fetch = function (...args) {
    const p = origFetch.apply(this, args);
    p.then(async (res) => {
      try {
        const ct = res.headers.get('content-type') || '';
        if (res.ok && /json|text\/plain|^$/i.test(ct)) {
          const l0 = parseInt(res.headers.get('content-length') || '0', 10);
          if (!l0 || l0 < 12e6) res.clone().text().then((t) => parseJsonText(t, res.url || location.href)).catch(() => {});
        }
        if (!res.ok || !looksBinary(ct)) return;
        const len = parseInt(res.headers.get('content-length') || '0', 10);
        if (len && len < 128) return;
        const rdr = res.clone().body?.getReader();
        if (!rdr) return;
        const { value } = await rdr.read();
        rdr.cancel().catch(() => {});
        if (!value) return;
        const ext = sniffBytes(value);
        if (ext) report({ url: abs(res.url || args[0]?.url || args[0]), ext, size: len || undefined, source: 'fetch' });
      } catch {}
    }).catch(() => {});
    return p;
  };

  const xhrOpen = XMLHttpRequest.prototype.open;
  XMLHttpRequest.prototype.open = function (m, url) {
    this.__mgUrl = url;
    this.addEventListener('load', () => {
      try {
        const rt = this.responseType;
        if (rt === 'json' && this.response && typeof this.response === 'object') harvestJson(this.response, this.responseURL || location.href);
        else if ((rt === '' || rt === 'text') && typeof this.responseText === 'string') parseJsonText(this.responseText, this.responseURL || location.href);
        let bytes;
        if (rt === 'arraybuffer' && this.response) bytes = new Uint8Array(this.response, 0, Math.min(512, this.response.byteLength));
        else if ((rt === '' || rt === 'text') && typeof this.responseText === 'string') {
          const t = this.responseText.slice(0, 512); bytes = Uint8Array.from(t, (c) => c.charCodeAt(0) & 255);
        } else if (rt === 'blob' && this.response) {
          this.response.slice(0, 512).arrayBuffer().then((b) => {
            const e = sniffBytes(new Uint8Array(b));
            if (e) report({ url: abs(this.responseURL || this.__mgUrl), ext: e, size: this.response.size, source: 'xhr' });
          });
          return;
        }
        if (!bytes) return;
        const ext = sniffBytes(bytes);
        if (ext) report({ url: abs(this.responseURL || this.__mgUrl), ext, size: this.response?.byteLength, source: 'xhr' });
      } catch {}
    });
    return xhrOpen.apply(this, arguments);
  };

  const origCreate = URL.createObjectURL;
  URL.createObjectURL = function (obj) {
    const url = origCreate.apply(this, arguments);
    try {
      if (obj instanceof Blob && obj.size > 256) {
        obj.slice(0, 512).arrayBuffer().then((b) => {
          let ext = sniffBytes(new Uint8Array(b));
          if (!ext && /^model\//.test(obj.type)) ext = obj.type.includes('gltf-binary') ? 'glb' : obj.type.split('/')[1].split('+')[0];
          if (ext) report({ url, ext, size: obj.size, source: 'blob' });
        });
      }
    } catch {}
    return url;
  };

  // ---- live three.js scenes (works when the page uses three.js >= r14x)
  try {
    const scenes = (window.__meshgrabScenes = window.__meshgrabScenes || []);
    let dev = window.__THREE_DEVTOOLS__;
    if (!dev) { dev = window.__THREE_DEVTOOLS__ = new EventTarget(); }
    dev.addEventListener?.('observe', (e) => { const o = e.detail; if (o && o.isScene && !scenes.includes(o)) scenes.push(o); });
    const MIN_TRIS = 10; // ignore tiny scenes (UI icons, logos, sprites) below this triangle count
    const check = () => scenes.forEach((sc, i) => {
      let m = 0, t = 0;
      sc.traverseVisible((o) => { if (o.isMesh && !o.isSprite && o.geometry?.attributes?.position) { const g = o.geometry; const n = (g.index ? g.index.count : g.attributes.position.count) / 3; if (n > 0) { m++; t += n; } } });
      if (m && t >= MIN_TRIS) report({ url: 'scene://' + i, ext: 'glb', name: 'scene-' + i + '.glb', label: 'Live 3D scene · ' + m + ' meshes · ' + Math.round(t).toLocaleString() + ' tris', group: 'scene-' + i, size: undefined, source: 'scene' });
    });
    setInterval(() => { if (scenes.length && !document.hidden) check(); }, 2500);
  } catch {}
})();
