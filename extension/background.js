// src/lib/sniff.js
var MODEL_EXTS = ["glb", "gltf", "obj", "fbx", "stl", "3mf", "usdz", "ply", "dae", "3ds", "drc", "vrm"];
var EXT_RE = new RegExp("\\.(" + MODEL_EXTS.join("|") + ")(?:$|[?#;])", "i");
var MODEL_MIME_RE = /^(model\/|application\/(x-)?(gltf|fbx|3mf|vnd\.ms-package\.3dmanufacturing))/i;
function extFromUrl(url) {
  try {
    if (/^(blob|data):/i.test(url)) return "";
    const p = new URL(url).pathname;
    const m = p.match(/\.([a-z0-9]{2,5})$/i);
    return m ? m[1].toLowerCase() : "";
  } catch {
    return "";
  }
}
function extFromMime(ct = "") {
  ct = ct.toLowerCase();
  if (ct.includes("gltf-binary")) return "glb";
  if (ct.includes("gltf")) return "gltf";
  if (ct.includes("model/obj")) return "obj";
  if (ct.includes("fbx")) return "fbx";
  if (ct.includes("stl")) return "stl";
  if (ct.includes("3mf") || ct.includes("3dmanufacturing")) return "3mf";
  if (ct.includes("usdz")) return "usdz";
  return "";
}
function filenameFromUrl(url, ext) {
  try {
    if (/^(blob|data):/i.test(url)) return "model." + (ext || "bin");
    const u = new URL(url);
    let n = decodeURIComponent(u.pathname.split("/").pop() || "") || "model";
    if (ext && !/\.[a-z0-9]{2,5}$/i.test(n)) n += "." + ext;
    return n.replace(/[\\/:*?"<>|]+/g, "_");
  } catch {
    return "model." + (ext || "bin");
  }
}
function sniffBytes(u8) {
  const s = (a, b) => {
    let r = "";
    for (let i = a; i < b && i < u8.length; i++) r += String.fromCharCode(u8[i]);
    return r;
  };
  if (s(0, 4) === "glTF") return "glb";
  if (s(0, 18) === "Kaydara FBX Binary") return "fbx";
  const head = s(0, 400);
  if (/^\s*solid[\s\S]*facet normal/.test(head)) return "stl";
  if (/^\s*\{[\s\S]{0,300}"asset"[\s\S]{0,200}"version"/.test(head) || /^\s*\{[\s\S]{0,300}"version"[\s\S]{0,200}"asset"/.test(head)) return head.includes('"generator"') || head.includes('"asset"') ? "gltf" : "";
  if (/^ply\r?\n/.test(head)) return "ply";
  if (s(0, 5) === "DRACO") return "drc";
  if (/^\s*;\s*FBX/.test(head) || /^\s*; FBX/.test(head)) return "fbx";
  return "";
}

// src/background.js
var KEY = (id) => "tab:" + id;
var queue = Promise.resolve();
var serial = (fn) => queue = queue.then(fn, fn);
async function getItems(tabId) {
  const r = await chrome.storage.session.get(KEY(tabId));
  return r[KEY(tabId)] || [];
}
async function setBadge(tabId, n) {
  try {
    await chrome.action.setBadgeBackgroundColor({ tabId, color: "#4f46e5" });
    await chrome.action.setBadgeText({ tabId, text: n ? String(n) : "" });
  } catch {
  }
}
function addItem(tabId, item) {
  if (tabId == null || tabId < 0) return;
  return serial(async () => {
    const items = await getItems(tabId);
    if (items.length > 400) items.splice(0, 100);
    const existing = items.find((i) => i.url === item.url);
    if (existing) {
      Object.assign(existing, Object.fromEntries(Object.entries(item).filter(([, v]) => v != null && v !== "")));
    } else {
      items.push({ ts: Date.now(), ...item });
    }
    await chrome.storage.session.set({ [KEY(tabId)]: items });
    await setBadge(tabId, items.length);
  });
}
chrome.webRequest.onHeadersReceived.addListener(
  (d) => {
    if (d.tabId < 0 || d.statusCode >= 400 || d.method === "OPTIONS") return;
    const h = {};
    for (const x of d.responseHeaders || []) h[x.name.toLowerCase()] = x.value;
    const ct = (h["content-type"] || "").split(";")[0].trim();
    const byExt = extFromUrl(d.url);
    if (!(EXT_RE.test(d.url) || MODEL_MIME_RE.test(ct)) && /octet-stream|binary|^$|x-/i.test(ct) && ["xmlhttprequest", "other"].includes(d.type)) sniffCandidate(d, h);
    const isExt = EXT_RE.test(d.url) || ["glb", "gltf", "obj", "fbx", "stl", "3mf", "usdz", "ply", "dae", "3ds", "drc", "vrm"].includes(byExt);
    const isMime = MODEL_MIME_RE.test(ct);
    if (!isExt && !isMime) return;
    const ext = byExt && isExt ? byExt : extFromMime(ct) || byExt;
    if (!ext) return;
    const size = parseInt(h["content-length"] || "0", 10) || void 0;
    addItem(d.tabId, { url: d.url, ext, size, mime: ct, name: filenameFromUrl(d.url, ext), frameId: d.frameId, source: "network" });
  },
  { urls: ["<all_urls>"] },
  ["responseHeaders"]
);
var sniffedKeys = /* @__PURE__ */ new Set();
var sniffing = 0;
async function sniffCandidate(d, h) {
  const size = parseInt(h["content-length"] || "0", 10);
  if (size && size < 2e3) return;
  let key;
  try {
    const u = new URL(d.url);
    key = u.origin + u.pathname;
  } catch {
    return;
  }
  if (sniffedKeys.has(key) || sniffing >= 4 || sniffedKeys.size > 500) return;
  sniffedKeys.add(key);
  sniffing++;
  try {
    const r = await fetch(d.url, { headers: { Range: "bytes=0-511" }, credentials: "include" });
    if (!r.ok) return;
    const ext = sniffBytes(new Uint8Array(await r.arrayBuffer()));
    if (ext) addItem(d.tabId, { url: d.url, ext, size: size || void 0, name: filenameFromUrl(d.url, ext), frameId: d.frameId, source: "sniff" });
  } catch {
  } finally {
    sniffing--;
  }
}
async function injectAll() {
  const tabs = await chrome.tabs.query({ url: ["http://*/*", "https://*/*"] });
  for (const t of tabs) {
    try {
      await chrome.scripting.executeScript({ target: { tabId: t.id, allFrames: true }, files: ["content.js"] });
      await chrome.scripting.executeScript({ target: { tabId: t.id, allFrames: true }, world: "MAIN", files: ["injected.js"] });
    } catch {
    }
  }
}
chrome.runtime.onInstalled.addListener(injectAll);
chrome.runtime.onStartup.addListener(() => {
});
chrome.tabs.onUpdated.addListener((tabId, info) => {
  if (info.status === "loading" && info.url) {
    serial(async () => {
      await chrome.storage.session.remove(KEY(tabId));
      await setBadge(tabId, 0);
    });
  }
});
chrome.tabs.onRemoved.addListener((tabId) => serial(() => chrome.storage.session.remove(KEY(tabId))));
chrome.runtime.onMessage.addListener((msg, sender, send) => {
  if (msg?.type === "found" && sender.tab) {
    for (const it of msg.items || []) addItem(sender.tab.id, { ...it, frameId: sender.frameId });
    return false;
  }
  if (msg?.type === "list") {
    getItems(msg.tabId).then(send);
    return true;
  }
  if (msg?.type === "clear") {
    serial(async () => {
      await chrome.storage.session.remove(KEY(msg.tabId));
      await setBadge(msg.tabId, 0);
    }).then(() => send(true));
    return true;
  }
  if (msg?.type === "exportScene") {
    const id = +String(msg.url).replace("scene://", "");
    const target = { tabId: msg.tabId, frameIds: [msg.frameId || 0] };
    chrome.scripting.executeScript({ target, world: "MAIN", func: (i) => {
      window.__mgExportReq = { id: i };
    }, args: [id] }).then(() => chrome.scripting.executeScript({ target, world: "MAIN", files: ["scene-export.js"] })).then(() => send({ ok: true }), (e) => send({ ok: false, error: String(e) }));
    return true;
  }
  if (msg?.type === "download") {
    chrome.downloads.download({ url: msg.url, filename: msg.filename, saveAs: false, conflictAction: "uniquify" }).then(
      (id) => send({ ok: true, id }),
      (e) => send({ ok: false, error: String(e) })
    );
    return true;
  }
});
