// Fetch a model (http(s), a blob: URL living inside a page, or a live scene://) into a Blob.
const CHUNK = 3 * 1024 * 1024;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
export async function fetchModel(url, { tabId, frameId = 0, onProgress } = {}) {
  if (/^(blob|scene):/i.test(url)) {
    if (tabId == null) throw new Error('This item only exists inside its original tab.');
    const opts = { frameId };
    if (url.startsWith('scene://')) {
      const r = await chrome.runtime.sendMessage({ type: 'exportScene', tabId, frameId, url });
      if (!r?.ok) throw new Error(r?.error || 'Could not start scene export');
    }
    let info;
    for (let i = 0; i < 120; i++) {
      info = await chrome.tabs.sendMessage(tabId, { type: 'blobInfo', url }, opts).catch(() => null);
      if (info && !info.pending) break;
      await sleep(500);
    }
    if (!info || info.error || info.pending) throw new Error(info?.error || 'Page is not reachable — reload the tab and retry.');
    const parts = [];
    for (let off = 0; off < info.size; off += CHUNK) {
      const r = await chrome.tabs.sendMessage(tabId, { type: 'blobChunk', url, offset: off, length: CHUNK }, opts);
      if (!r || r.error) throw new Error(r?.error || 'Chunk read failed');
      const bin = atob(r.data); const u8 = new Uint8Array(bin.length);
      for (let i = 0; i < bin.length; i++) u8[i] = bin.charCodeAt(i);
      parts.push(u8); onProgress?.(Math.min(1, (off + CHUNK) / info.size));
    }
    return new Blob(parts, { type: info.mime });
  }
  const res = await fetch(url, { credentials: 'include' });
  if (!res.ok) throw new Error('HTTP ' + res.status);
  const total = +res.headers.get('content-length') || 0;
  if (!res.body || !total || !onProgress) return await res.blob();
  const rd = res.body.getReader(); const parts = []; let got = 0;
  for (;;) { const { done, value } = await rd.read(); if (done) break; parts.push(value); got += value.length; onProgress(got / total); }
  return new Blob(parts, { type: res.headers.get('content-type') || '' });
}
// Look at a pasted link: find out what it is and what to call it.
export async function probeLink(url) {
  const out = { url, ok: true };
  try {
    const r = await fetch(url, { headers: { Range: 'bytes=0-511' }, credentials: 'include' });
    out.status = r.status; out.mime = (r.headers.get('content-type') || '').split(';')[0].trim();
    const cd = r.headers.get('content-disposition') || '';
    const m = cd.match(/filename\*=(?:UTF-8'')?([^;]+)/i) || cd.match(/filename="?([^";]+)"?/i);
    if (m) { try { out.filename = decodeURIComponent(m[1].trim().replace(/^"|"$/g, '')); } catch { out.filename = m[1]; } }
    const cr = r.headers.get('content-range'); out.size = cr ? +cr.split('/')[1] || undefined : +r.headers.get('content-length') || undefined;
    if (r.ok) out.head = new Uint8Array(await r.arrayBuffer()); else out.ok = false;
  } catch (e) { out.ok = false; out.error = String(e.message || e); }
  return out;
}
