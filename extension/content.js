(() => {
  // src/lib/sniff.js
  var MODEL_EXTS = ["glb", "gltf", "obj", "fbx", "stl", "3mf", "usdz", "ply", "dae", "3ds", "drc", "vrm"];
  var EXT_RE = new RegExp("\\.(" + MODEL_EXTS.join("|") + ")(?:$|[?#;])", "i");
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

  // src/content.js
  (function() {
    if (window.__mgContent) return;
    window.__mgContent = true;
    const found = /* @__PURE__ */ new Map();
    let pending = [];
    let timer;
    function push(item) {
      const prev = found.get(item.url);
      if (prev && (prev.label || "") === (item.label || "") && (prev.thumb || "") === (item.thumb || "")) return;
      found.set(item.url, { ...prev, ...item });
      pending.push(item);
      clearTimeout(timer);
      timer = setTimeout(() => {
        const items = pending;
        pending = [];
        try {
          chrome.runtime.sendMessage({ type: "found", items });
        } catch {
        }
      }, 150);
    }
    const sceneBlobs = /* @__PURE__ */ new Map();
    const sceneErr = /* @__PURE__ */ new Map();
    window.addEventListener("message", (e) => {
      if (e.source !== window || !e.data || e.data.__meshgrab !== 1) return;
      const d = e.data;
      if (d.kind === "found") {
        const it = d.item;
        push({ ...it, name: it.name || filenameFromUrl(it.url, it.ext) });
      } else if (d.kind === "sceneBlob") sceneBlobs.set(d.url, new Blob([d.buffer], { type: "model/gltf-binary" }));
      else if (d.kind === "sceneError") sceneErr.set(d.url, d.error);
    });
    const addUrl = (u, source) => {
      if (!u) return;
      let url;
      try {
        url = new URL(u, location.href).href;
      } catch {
        return;
      }
      if (/^(blob|data):/.test(url) || !EXT_RE.test(url)) return;
      const ext = extFromUrl(url);
      if (ext) push({ url, ext, name: filenameFromUrl(url, ext), source });
    };
    function scan() {
      document.querySelectorAll("model-viewer[src], model-viewer[ios-src]").forEach((el) => {
        addUrl(el.getAttribute("src"), "model-viewer");
        addUrl(el.getAttribute("ios-src"), "model-viewer");
      });
      document.querySelectorAll("a[href]").forEach((a) => addUrl(a.getAttribute("href"), "link"));
      document.querySelectorAll("a-asset-item[src], [gltf-model]").forEach((el) => addUrl(el.getAttribute("src") || (el.getAttribute("gltf-model") || "").replace(/^url\((.*)\)$/, "$1"), "a-frame"));
      document.querySelectorAll("source[src], object[data], embed[src]").forEach((el) => addUrl(el.getAttribute("src") || el.getAttribute("data"), "embed"));
    }
    const SKIP = /\.(js|mjs|css|png|jpe?g|gif|webp|avif|svg|ico|woff2?|ttf|otf|mp4|webm|mp3|wav|json|html?|map|wasm|txt|xml)(?:$|[?#])/i;
    const sniffed = /* @__PURE__ */ new Set();
    let sniffN = 0;
    async function sniffUrl(url) {
      if (sniffed.has(url) || sniffN >= 80) return;
      sniffed.add(url);
      sniffN++;
      try {
        const r = await fetch(url, { headers: { Range: "bytes=0-511" }, credentials: "include" });
        if (!r.ok) return;
        const ext = sniffBytes(new Uint8Array(await r.arrayBuffer()));
        if (ext) push({ url, ext, name: filenameFromUrl(url, ext), source: "sniff" });
      } catch {
      }
    }
    function onEntry(e) {
      const u = e.name;
      if (!u || /^(data|blob):/.test(u)) return;
      if (EXT_RE.test(u)) {
        const ext = extFromUrl(u);
        if (ext) push({ url: u, ext, name: filenameFromUrl(u, ext), source: "history", size: e.encodedBodySize || void 0 });
        return;
      }
      if (!["fetch", "xmlhttprequest", "other"].includes(e.initiatorType) || SKIP.test(u)) return;
      const size = Math.max(e.encodedBodySize || 0, e.transferSize || 0);
      let cross = false;
      try {
        cross = new URL(u).origin !== location.origin;
      } catch {
      }
      if (size >= 2e4 || size === 0 && cross) sniffUrl(u);
    }
    function replayTiming() {
      try {
        performance.getEntriesByType("resource").forEach(onEntry);
      } catch {
      }
    }
    try {
      new PerformanceObserver((l) => l.getEntries().forEach(onEntry)).observe({ type: "resource", buffered: true });
    } catch {
    }
    function start() {
      scan();
      replayTiming();
      new MutationObserver(() => {
        clearTimeout(start.t);
        start.t = setTimeout(scan, 600);
      }).observe(document.documentElement, { childList: true, subtree: true, attributes: true, attributeFilter: ["src", "href"] });
    }
    if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", start);
    else start();
    const blobCache = /* @__PURE__ */ new Map();
    async function getBlob(url) {
      if (url.startsWith("scene://")) return sceneBlobs.get(url) || null;
      if (!blobCache.has(url)) {
        const r = await fetch(url);
        blobCache.set(url, await r.blob());
        setTimeout(() => blobCache.delete(url), 10 * 60 * 1e3);
      }
      return blobCache.get(url);
    }
    const b64 = (buf) => {
      const u8 = new Uint8Array(buf);
      let s = "";
      for (let i = 0; i < u8.length; i += 32768) s += String.fromCharCode.apply(null, u8.subarray(i, i + 32768));
      return btoa(s);
    };
    chrome.runtime.onMessage.addListener((msg, _s, send) => {
      if (msg?.type === "blobInfo") {
        getBlob(msg.url).then((b) => send(b ? { size: b.size, mime: b.type } : sceneErr.has(msg.url) ? { error: "Scene export failed: " + sceneErr.get(msg.url) } : { pending: true }), (e) => send({ error: String(e) }));
        return true;
      }
      if (msg?.type === "blobChunk") {
        getBlob(msg.url).then(async (b) => send(b ? { data: b64(await b.slice(msg.offset, msg.offset + msg.length).arrayBuffer()) } : { error: "Not available" }), (e) => send({ error: String(e) }));
        return true;
      }
      if (msg?.type === "rescan") {
        scan();
        replayTiming();
        pending = [...found.values()];
        clearTimeout(timer);
        timer = setTimeout(() => {
          const items = pending;
          pending = [];
          try {
            chrome.runtime.sendMessage({ type: "found", items });
          } catch {
          }
        }, 100);
        send(true);
      }
    });
  })();
})();
