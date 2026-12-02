// Isolated-world content script: DOM scan, resource-timing replay, byte sniffing, relay, blob/scene reader.
import { EXT_RE, extFromUrl, filenameFromUrl, sniffBytes } from './lib/sniff.js';

(function () {
  if (window.__mgContent) return; window.__mgContent = true;
  const found = new Map(); let pending = []; let timer;
  function push(item) {
    const prev = found.get(item.url);
    if (prev && (prev.label || '') === (item.label || '') && (prev.thumb || '') === (item.thumb || '')) return;
    found.set(item.url, { ...prev, ...item });
    pending.push(item);
    clearTimeout(timer);
    timer = setTimeout(() => {
      const items = pending; pending = [];
      try { chrome.runtime.sendMessage({ type: 'found', items }); } catch {}
    }, 150);
  }
  const sceneBlobs = new Map(); const sceneErr = new Map();
  window.addEventListener('message', (e) => {
    if (e.source !== window || !e.data || e.data.__meshgrab !== 1) return;
    const d = e.data;
    if (d.kind === 'found') { const it = d.item; push({ ...it, name: it.name || filenameFromUrl(it.url, it.ext) }); }
    else if (d.kind === 'sceneBlob') sceneBlobs.set(d.url, new Blob([d.buffer], { type: 'model/gltf-binary' }));
    else if (d.kind === 'sceneError') sceneErr.set(d.url, d.error);
  });

  const addUrl = (u, source) => {
    if (!u) return;
    let url; try { url = new URL(u, location.href).href; } catch { return; }
    if (/^(blob|data):/.test(url) || !EXT_RE.test(url)) return;
    const ext = extFromUrl(url); if (ext) push({ url, ext, name: filenameFromUrl(url, ext), source });
  };
  function scan() {
    document.querySelectorAll('model-viewer[src], model-viewer[ios-src]').forEach((el) => { addUrl(el.getAttribute('src'), 'model-viewer'); addUrl(el.getAttribute('ios-src'), 'model-viewer'); });
    document.querySelectorAll('a[href]').forEach((a) => addUrl(a.getAttribute('href'), 'link'));
    document.querySelectorAll('a-asset-item[src], [gltf-model]').forEach((el) => addUrl(el.getAttribute('src') || (el.getAttribute('gltf-model') || '').replace(/^url\((.*)\)$/, '$1'), 'a-frame'));
    document.querySelectorAll('source[src], object[data], embed[src]').forEach((el) => addUrl(el.getAttribute('src') || el.getAttribute('data'), 'embed'));
  }
  // --- Resource Timing: catches everything the page already loaded (even before this script ran / from cache)
  const SKIP = /\.(js|mjs|css|png|jpe?g|gif|webp|avif|svg|ico|woff2?|ttf|otf|mp4|webm|mp3|wav|json|html?|map|wasm|txt|xml)(?:$|[?#])/i;
  const sniffed = new Set(); let sniffN = 0;
  async function sniffUrl(url) {
    if (sniffed.has(url) || sniffN >= 80) return; sniffed.add(url); sniffN++;
    try {
      const r = await fetch(url, { headers: { Range: 'bytes=0-511' }, credentials: 'include' });
      if (!r.ok) return;
      const ext = sniffBytes(new Uint8Array(await r.arrayBuffer()));
      if (ext) push({ url, ext, name: filenameFromUrl(url, ext), source: 'sniff' });
    } catch {}
  }
  function onEntry(e) {
    const u = e.name; if (!u || /^(data|blob):/.test(u)) return;
    if (EXT_RE.test(u)) { const ext = extFromUrl(u); if (ext) push({ url: u, ext, name: filenameFromUrl(u, ext), source: 'history', size: e.encodedBodySize || undefined }); return; }
    if (!['fetch', 'xmlhttprequest', 'other'].includes(e.initiatorType) || SKIP.test(u)) return;
    const size = Math.max(e.encodedBodySize || 0, e.transferSize || 0);
    let cross = false; try { cross = new URL(u).origin !== location.origin; } catch {}
    if (size >= 20000 || (size === 0 && cross)) sniffUrl(u);
  }
  function replayTiming() { try { performance.getEntriesByType('resource').forEach(onEntry); } catch {} }
  try { new PerformanceObserver((l) => l.getEntries().forEach(onEntry)).observe({ type: 'resource', buffered: true }); } catch {}
  function start() {
    scan(); replayTiming();
    new MutationObserver(() => { clearTimeout(start.t); start.t = setTimeout(scan, 600); }).observe(document.documentElement, { childList: true, subtree: true, attributes: true, attributeFilter: ['src', 'href'] });
  }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', start); else start();

  // --- blob / scene transfer to extension pages
  const blobCache = new Map();
  async function getBlob(url) {
    if (url.startsWith('scene://')) return sceneBlobs.get(url) || null;
    if (!blobCache.has(url)) { const r = await fetch(url); blobCache.set(url, await r.blob()); setTimeout(() => blobCache.delete(url), 10 * 60 * 1000); }
    return blobCache.get(url);
  }
  const b64 = (buf) => { const u8 = new Uint8Array(buf); let s = ''; for (let i = 0; i < u8.length; i += 0x8000) s += String.fromCharCode.apply(null, u8.subarray(i, i + 0x8000)); return btoa(s); };
  chrome.runtime.onMessage.addListener((msg, _s, send) => {
    if (msg?.type === 'blobInfo') {
      getBlob(msg.url).then((b) => send(b ? { size: b.size, mime: b.type } : sceneErr.has(msg.url) ? { error: 'Scene export failed: ' + sceneErr.get(msg.url) } : { pending: true }), (e) => send({ error: String(e) }));
      return true;
    }
    if (msg?.type === 'blobChunk') {
      getBlob(msg.url).then(async (b) => send(b ? { data: b64(await b.slice(msg.offset, msg.offset + msg.length).arrayBuffer()) } : { error: 'Not available' }), (e) => send({ error: String(e) }));
      return true;
    }
    if (msg?.type === 'rescan') { scan(); replayTiming(); pending = [...found.values()]; clearTimeout(timer); timer = setTimeout(() => { const items = pending; pending = []; try { chrome.runtime.sendMessage({ type: 'found', items }); } catch {} }, 100); send(true); }
  });
})();
