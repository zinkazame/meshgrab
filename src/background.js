import { EXT_RE, MODEL_MIME_RE, extFromUrl, extFromMime, filenameFromUrl, sniffBytes } from './lib/sniff.js';

// Per-tab list of detected models, kept in session storage so it survives
// service-worker restarts.
const KEY = (id) => 'tab:' + id;
let queue = Promise.resolve();
const serial = (fn) => (queue = queue.then(fn, fn));

async function getItems(tabId) {
  const r = await chrome.storage.session.get(KEY(tabId));
  return r[KEY(tabId)] || [];
}
async function setBadge(tabId, n) {
  try {
    await chrome.action.setBadgeBackgroundColor({ tabId, color: '#4f46e5' });
    await chrome.action.setBadgeText({ tabId, text: n ? String(n) : '' });
  } catch {}
}
function addItem(tabId, item) {
  if (tabId == null || tabId < 0) return;
  return serial(async () => {
    const items = await getItems(tabId);
    if (items.length > 400) items.splice(0, 100);
    const existing = items.find((i) => i.url === item.url);
    if (existing) {
      Object.assign(existing, Object.fromEntries(Object.entries(item).filter(([, v]) => v != null && v !== '')));
    } else {
      items.push({ ts: Date.now(), ...item });
    }
    await chrome.storage.session.set({ [KEY(tabId)]: items });
    await setBadge(tabId, items.length);
  });
}

chrome.webRequest.onHeadersReceived.addListener(
  (d) => {
    if (d.tabId < 0 || d.statusCode >= 400 || d.method === 'OPTIONS') return;
    const h = {};
    for (const x of d.responseHeaders || []) h[x.name.toLowerCase()] = x.value;
    const ct = (h['content-type'] || '').split(';')[0].trim();
    const byExt = extFromUrl(d.url);
    if (!(EXT_RE.test(d.url) || MODEL_MIME_RE.test(ct)) && /octet-stream|binary|^$|x-/i.test(ct) && ['xmlhttprequest', 'other'].includes(d.type)) sniffCandidate(d, h);
    const isExt = EXT_RE.test(d.url) || ['glb','gltf','obj','fbx','stl','3mf','usdz','ply','dae','3ds','drc','vrm'].includes(byExt);
    const isMime = MODEL_MIME_RE.test(ct);
    if (!isExt && !isMime) return;
    // gltf json sidecar buffers etc. are tiny .bin files, not models
    const ext = byExt && isExt ? byExt : extFromMime(ct) || byExt;
    if (!ext) return;
    const size = parseInt(h['content-length'] || '0', 10) || undefined;
    addItem(d.tabId, { url: d.url, ext, size, mime: ct, name: filenameFromUrl(d.url, ext), frameId: d.frameId, source: 'network' });
  },
  { urls: ['<all_urls>'] },
  ['responseHeaders']
);

// Responses with no model-looking name/MIME (workers, signed CDN URLs): peek at the first bytes.
const sniffedKeys = new Set(); let sniffing = 0;
async function sniffCandidate(d, h) {
  const size = parseInt(h['content-length'] || '0', 10);
  if (size && size < 2000) return;
  let key; try { const u = new URL(d.url); key = u.origin + u.pathname; } catch { return; }
  if (sniffedKeys.has(key) || sniffing >= 4 || sniffedKeys.size > 500) return;
  sniffedKeys.add(key); sniffing++;
  try {
    const r = await fetch(d.url, { headers: { Range: 'bytes=0-511' }, credentials: 'include' });
    if (!r.ok) return;
    const ext = sniffBytes(new Uint8Array(await r.arrayBuffer()));
    if (ext) addItem(d.tabId, { url: d.url, ext, size: size || undefined, name: filenameFromUrl(d.url, ext), frameId: d.frameId, source: 'sniff' });
  } catch {} finally { sniffing--; }
}

// Attach to tabs that were already open when the extension was installed / updated.
async function injectAll() {
  const tabs = await chrome.tabs.query({ url: ['http://*/*', 'https://*/*'] });
  for (const t of tabs) {
    try {
      await chrome.scripting.executeScript({ target: { tabId: t.id, allFrames: true }, files: ['content.js'] });
      await chrome.scripting.executeScript({ target: { tabId: t.id, allFrames: true }, world: 'MAIN', files: ['injected.js'] });
    } catch {}
  }
}
chrome.runtime.onInstalled.addListener(injectAll);
chrome.runtime.onStartup.addListener(() => {});
chrome.tabs.onUpdated.addListener((tabId, info) => {
  // Clear on a top-level navigation (status loading with a new url)
  if (info.status === 'loading' && info.url) {
    serial(async () => {
      await chrome.storage.session.remove(KEY(tabId));
      await setBadge(tabId, 0);
    });
  }
});
chrome.tabs.onRemoved.addListener((tabId) => serial(() => chrome.storage.session.remove(KEY(tabId))));

chrome.runtime.onMessage.addListener((msg, sender, send) => {
  if (msg?.type === 'found' && sender.tab) {
    for (const it of msg.items || []) addItem(sender.tab.id, { ...it, frameId: sender.frameId });
    return false;
  }
  if (msg?.type === 'list') {
    getItems(msg.tabId).then(send);
    return true;
  }
  if (msg?.type === 'clear') {
    serial(async () => { await chrome.storage.session.remove(KEY(msg.tabId)); await setBadge(msg.tabId, 0); }).then(() => send(true));
    return true;
  }
  if (msg?.type === 'exportScene') {
    const id = +String(msg.url).replace('scene://', '');
    const target = { tabId: msg.tabId, frameIds: [msg.frameId || 0] };
    chrome.scripting.executeScript({ target, world: 'MAIN', func: (i) => { window.__mgExportReq = { id: i }; }, args: [id] })
      .then(() => chrome.scripting.executeScript({ target, world: 'MAIN', files: ['scene-export.js'] }))
      .then(() => send({ ok: true }), (e) => send({ ok: false, error: String(e) }));
    return true;
  }
  if (msg?.type === 'download') {
    chrome.downloads.download({ url: msg.url, filename: msg.filename, saveAs: false, conflictAction: 'uniquify' }).then(
      (id) => send({ ok: true, id }), (e) => send({ ok: false, error: String(e) }));
    return true;
  }
});
