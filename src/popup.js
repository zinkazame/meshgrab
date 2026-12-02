import { fmtBytes, filenameFromUrl, extFromUrl, extFromMime, sniffBytes, MODEL_EXTS } from './lib/sniff.js';
import { fetchModel, probeLink } from './lib/transfer.js';
import { thumbnailFor, getCached, putCached } from './lib/thumb.js';
const $ = (s) => document.querySelector(s);
let tab, items = [];
let thumbCache = {}; let renderQueue = []; let rendering = false; const failed = new Set();
const status = (t, cls = '') => { $('#status').textContent = t || ''; $('#status').className = 'status ' + cls; };
const lstatus = (t, cls = '') => { $('#linkstatus').textContent = t || ''; $('#linkstatus').className = 'status ' + cls; };
const RANK = ['glb', 'gltf', 'vrm', 'fbx', 'obj', 'stl', '3mf', 'ply', 'dae', '3ds', 'drc', 'usdz'];
const rank = (e) => { const i = RANK.indexOf(e); return i < 0 ? 99 : i; };
const safe = (s) => String(s).replace(/[\\/:*?"<>|\x00-\x1f]+/g, '_').replace(/\s+/g, ' ').trim().slice(0, 80);
const fileNameFor = (it) => it.label && it.source === 'api' ? safe(it.label) + '.' + it.ext : (it.name || filenameFromUrl(it.url, it.ext));

async function load() {
  [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  items = (await chrome.runtime.sendMessage({ type: 'list', tabId: tab.id })) || [];
  thumbCache = await getCached(items).catch(() => ({}));
  render();
  pump();
}
function groups() {
  const g = new Map();
  for (const it of items) { const k = it.group ? 'g:' + it.group : 'u:' + it.url; if (!g.has(k)) g.set(k, []); g.get(k).push(it); }
  return [...g.values()].map((arr) => arr.sort((a, b) => rank(a.ext) - rank(b.ext)));
}
function render() {
  renderQueue = [];
  const ul = $('#list'); ul.innerHTML = '';
  const gs = groups();
  $('#count').textContent = gs.length ? gs.length + ' model' + (gs.length > 1 ? 's' : '') : '';
  $('#empty').hidden = gs.length > 0; $('#bulk').hidden = gs.length < 2;
  for (const arr of gs) {
    const first = arr[0]; const li = document.createElement('li'); li.className = 'card';
    const th = document.createElement('div'); th.className = 'th'; th.dataset.ext = first.ext;
    const apiThumb = first.thumb || (arr.find((a) => a.thumb) || {}).thumb;
    const setImg = (src, onerr) => { const im = new Image(); im.alt = ''; im.onload = () => { th.textContent = ''; th.append(im); th.classList.add('has'); }; if (onerr) im.onerror = onerr; im.src = src; };
    const placeholder = () => { th.innerHTML = '<span class="ph">◆</span><span class="ex"></span>'; th.querySelector('.ex').textContent = first.ext; };
    const cached = thumbCache[first.url];
    const queueRender = () => { placeholder(); th.classList.add('pending'); renderQueue.push({ it: arr[0], th, setImg }); };
    if (cached) setImg(cached, queueRender); else if (apiThumb) setImg(apiThumb, queueRender); else queueRender();
    const main = document.createElement('div'); main.className = 'main';
    const title = first.label || first.name || filenameFromUrl(first.url, first.ext);
    const meta = [fmtBytes(first.size), first.source === 'api' ? 'workspace' : first.source, first.url.startsWith('blob:') || first.url.startsWith('scene:') ? 'in-page' : (() => { try { return new URL(first.url).hostname; } catch { return ''; } })()].filter(Boolean).join(' · ');
    main.innerHTML = `<div class="row"><span class="name"></span></div><div class="meta"></div><div class="chips"></div>`;
    main.querySelector('.name').textContent = title; main.querySelector('.name').title = title; main.querySelector('.meta').textContent = meta;
    const chips = main.querySelector('.chips');
    for (const it of arr) {
      const b = document.createElement('button'); b.className = 'primary'; b.textContent = '↓ ' + it.ext; b.title = fileNameFor(it) + (it.size ? ' · ' + fmtBytes(it.size) : '');
      b.onclick = () => download(it, b); chips.append(b);
    }
    const wb = document.createElement('button'); wb.className = 'wb'; wb.textContent = 'Convert / Textures…'; wb.onclick = () => openWb(arr[0]); chips.append(wb);
    li.append(th, main); ul.append(li);
  }
}
// Render previews one at a time (visible cards first); results are cached for next time.
async function pump() {
  if (rendering) return; rendering = true;
  try {
    while (renderQueue.length) {
      const job = renderQueue.shift();
      if (!job.th.isConnected || failed.has(job.it.url)) { job.th.classList.remove('pending'); continue; }
      try {
        const url = await thumbnailFor(job.it, { tabId: tab.id });
        job.setImg(url); job.th.classList.remove('pending');
        putCached(job.it.url, url).catch(() => {});
      } catch (e) { failed.add(job.it.url); job.th.classList.remove('pending'); job.th.title = 'No preview: ' + (e.message || e); }
    }
  } finally { rendering = false; }
}
async function download(it, btn) {
  if (btn) btn.disabled = true;
  try { await downloadOne(it); status('Saved ' + fileNameFor(it) + ' → Downloads/MeshGrab', 'ok'); }
  catch (e) { status('Failed: ' + e.message, 'err'); }
  if (btn) btn.disabled = false;
}
async function downloadOne(it) {
  const filename = 'MeshGrab/' + fileNameFor(it);
  if (/^https?:/.test(it.url)) {
    const r = await chrome.runtime.sendMessage({ type: 'download', url: it.url, filename });
    if (!r.ok) throw new Error(r.error);
  } else {
    status('Reading from page…');
    const blob = await fetchModel(it.url, { tabId: tab.id, frameId: it.frameId, onProgress: (p) => status('Reading from page… ' + Math.round(p * 100) + '%') });
    const url = URL.createObjectURL(blob);
    await chrome.downloads.download({ url, filename, conflictAction: 'uniquify' });
    setTimeout(() => URL.revokeObjectURL(url), 120000);
  }
}
function openWb(it) {
  const q = new URLSearchParams({ url: it.url, ext: it.ext, name: fileNameFor(it), tab: tab.id, frame: it.frameId || 0 });
  chrome.tabs.create({ url: chrome.runtime.getURL('workbench.html') + '?' + q });
}
$('#dl-all').onclick = async () => {
  const pref = $('#pref').value; const gs = groups(); let ok = 0, bad = 0; $('#dl-all').disabled = true;
  for (const arr of gs) {
    const it = (pref !== 'best' && arr.find((a) => a.ext === pref)) || arr[0];
    status(`Downloading ${ok + bad + 1}/${gs.length}…`);
    try { await downloadOne(it); ok++; } catch { bad++; }
  }
  status(`Downloaded ${ok} model(s)` + (bad ? `, ${bad} failed` : '') + ' → Downloads/MeshGrab', bad ? 'err' : 'ok'); $('#dl-all').disabled = false;
};

// ------------------------------------------------ pasted links
const parseLinks = () => [...new Set(($('#links').value.match(/https?:\/\/[^\s"'<>]+/gi) || []).map((u) => u.replace(/[),.;]+$/, '')))];
async function resolveLink(url) {
  const p = await probeLink(url);
  let ext = (p.filename && extFromUrl('http://x/' + p.filename)) || extFromUrl(url) || (p.head && sniffBytes(p.head)) || extFromMime(p.mime);
  const html = /text\/html/i.test(p.mime || '') && !(p.head && sniffBytes(p.head));
  let name = p.filename || filenameFromUrl(url, ext);
  if (ext && !new RegExp('\\.' + ext + '$', 'i').test(name)) name += '.' + ext;
  return { ...p, ext, name: safe(name), html };
}
$('#dl-links').onclick = async () => {
  const urls = parseLinks(); if (!urls.length) return lstatus('Paste one or more http(s) links first.', 'err');
  $('#dl-links').disabled = true; const lines = [];
  for (let i = 0; i < urls.length; i++) {
    lstatus(lines.concat(`(${i + 1}/${urls.length}) checking…`).join('\n'));
    const r = await resolveLink(urls[i]); const short = r.name || urls[i].slice(0, 40);
    if (r.html) { lines.push(`✗ ${short}: this is a web page, not a model file`); continue; }
    if (!r.ok && r.status && r.status !== 416) { lines.push(`✗ ${short}: HTTP ${r.status}`); continue; }
    try {
      const d = await chrome.runtime.sendMessage({ type: 'download', url: urls[i], filename: 'MeshGrab/' + (r.name || 'model.bin') });
      lines.push(d.ok ? `✓ ${short}${r.ext ? '' : ' (type unknown)'}${r.size ? ' · ' + fmtBytes(r.size) : ''}` : `✗ ${short}: ${d.error}`);
    } catch (e) { lines.push(`✗ ${short}: ${e.message}`); }
  }
  lstatus(lines.join('\n'), lines.every((l) => l[0] === '✓') ? 'ok' : ''); $('#dl-links').disabled = false;
};
$('#wb-link').onclick = async () => {
  const urls = parseLinks(); if (!urls.length) return lstatus('Paste a link first.', 'err');
  const r = await resolveLink(urls[0]);
  chrome.tabs.create({ url: chrome.runtime.getURL('workbench.html') + '?' + new URLSearchParams({ url: urls[0], ext: r.ext || '', name: r.name || '' }) });
};
$('#links').addEventListener('keydown', (e) => { if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) $('#dl-links').click(); });

$('#open').onclick = () => chrome.tabs.create({ url: chrome.runtime.getURL('workbench.html') });
$('#clear').onclick = async () => { await chrome.runtime.sendMessage({ type: 'clear', tabId: tab.id }); load(); };
$('#rescan').onclick = async () => { try { await chrome.tabs.sendMessage(tab.id, { type: 'rescan' }); } catch {} setTimeout(load, 900); };
$('#reload').onclick = () => { chrome.tabs.reload(tab.id); status('Tab reloading — reopen MeshGrab once the page has loaded your models.'); };
load();
