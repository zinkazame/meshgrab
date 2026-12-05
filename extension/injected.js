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

  // src/lib/harvest.js
  var NAME_KEYS = ["name", "title", "prompt", "filename", "file_name", "label", "display_name"];
  var THUMB_KEYS = ["thumbnail_url", "thumbnailUrl", "thumbnail", "thumb", "preview_url", "previewUrl", "preview", "cover", "cover_url", "image", "image_url", "poster"];
  var ID_KEYS = ["id", "task_id", "taskId", "uuid", "model_id", "modelId", "_id", "slug"];
  var looksUrl = (s) => typeof s === "string" && s.length > 6 && s.length < 4096 && !/\s/.test(s) && (/^(https?:)?\/\//i.test(s) || s[0] === "/");
  function abs(s, base) {
    try {
      const u = new URL(s, base);
      return /^https?:$/.test(u.protocol) ? u.href : null;
    } catch {
      return null;
    }
  }
  var modelUrl = (s, base) => looksUrl(s) && EXT_RE.test(s) ? abs(s, base) : null;
  var pick = (o, keys) => {
    for (const k of keys) {
      const v = o[k];
      if (typeof v === "string" && v || typeof v === "number") return String(v);
    }
  };
  function harvest(root, base, limit = 3e5) {
    const out = [];
    const seen = /* @__PURE__ */ new Set();
    let n = 0;
    const direct = (o) => {
      const r = [];
      const take = (k, v) => {
        const u = modelUrl(v, base);
        if (u) r.push([k, u]);
      };
      for (const [k, v] of Object.entries(o)) {
        if (typeof v === "string") take(k, v);
        else if (Array.isArray(v)) {
          if (v.length <= 16) for (const x of v) {
            if (typeof x === "string") take(k, x);
            else if (x && typeof x === "object" && !Array.isArray(x)) {
              for (const [k2, v2] of Object.entries(x)) if (typeof v2 === "string") take(k2, v2);
            }
          }
        } else if (v && typeof v === "object") {
          for (const [k2, v2] of Object.entries(v)) if (typeof v2 === "string") take(k2, v2);
        }
      }
      return r;
    };
    const visit = (o, depth, ctx) => {
      if (!o || typeof o !== "object" || depth > 14 || ++n > limit) return;
      if (Array.isArray(o)) {
        for (const x of o) visit(x, depth + 1, ctx);
        return;
      }
      const own = { label: pick(o, NAME_KEYS), id: pick(o, ID_KEYS), thumb: pick(o, THUMB_KEYS) };
      const c = { label: own.label || ctx.label, id: own.id || ctx.id, thumb: own.thumb && looksUrl(own.thumb) ? own.thumb : ctx.thumb };
      const urls = direct(o);
      for (const [k, u] of urls) {
        if (seen.has(u)) continue;
        seen.add(u);
        out.push({ url: u, ext: extFromUrl(u) || k.toLowerCase(), label: c.label && c.label.length < 160 ? c.label : void 0, thumb: c.thumb ? abs(c.thumb, base) || void 0 : void 0, group: String(c.id || c.label || "").slice(0, 120) || void 0 });
      }
      for (const v of Object.values(o)) if (v && typeof v === "object") visit(v, depth + 1, c);
    };
    visit(root, 0, {});
    return out;
  }

  // src/injected.js
  (() => {
    if (window.__meshgrabHooked) return;
    window.__meshgrabHooked = true;
    const seen = /* @__PURE__ */ new Set();
    const sig = /* @__PURE__ */ new Map();
    const report = (item) => {
      const k = item.url, s2 = (item.label || "") + "|" + (item.thumb || "");
      if (seen.has(k) && sig.get(k) === s2) return;
      seen.add(k);
      sig.set(k, s2);
      window.postMessage({ __meshgrab: 1, kind: "found", item }, "*");
    };
    const harvestJson = (data, base) => {
      try {
        for (const it of harvest(data, base)) report({ ...it, source: "api" });
      } catch {
      }
    };
    const parseJsonText = (t, base) => {
      if (!t || t.length > 12e6 || !/^\s*[\[{]/.test(t)) return;
      try {
        harvestJson(JSON.parse(t), base);
      } catch {
      }
    };
    const abs2 = (u) => {
      try {
        return new URL(u, location.href).href;
      } catch {
        return String(u);
      }
    };
    const looksBinary = (ct) => !ct || /octet-stream|binary|model\/|text\/plain|json|x-/i.test(ct);
    const origFetch = window.fetch;
    window.fetch = function(...args) {
      const p = origFetch.apply(this, args);
      p.then(async (res) => {
        try {
          const ct = res.headers.get("content-type") || "";
          if (res.ok && /json|text\/plain|^$/i.test(ct)) {
            const l0 = parseInt(res.headers.get("content-length") || "0", 10);
            if (!l0 || l0 < 12e6) res.clone().text().then((t) => parseJsonText(t, res.url || location.href)).catch(() => {
            });
          }
          if (!res.ok || !looksBinary(ct)) return;
          const len = parseInt(res.headers.get("content-length") || "0", 10);
          if (len && len < 128) return;
          const rdr = res.clone().body?.getReader();
          if (!rdr) return;
          const { value } = await rdr.read();
          rdr.cancel().catch(() => {
          });
          if (!value) return;
          const ext = sniffBytes(value);
          if (ext) report({ url: abs2(res.url || args[0]?.url || args[0]), ext, size: len || void 0, source: "fetch" });
        } catch {
        }
      }).catch(() => {
      });
      return p;
    };
    const xhrOpen = XMLHttpRequest.prototype.open;
    XMLHttpRequest.prototype.open = function(m, url) {
      this.__mgUrl = url;
      this.addEventListener("load", () => {
        try {
          const rt = this.responseType;
          if (rt === "json" && this.response && typeof this.response === "object") harvestJson(this.response, this.responseURL || location.href);
          else if ((rt === "" || rt === "text") && typeof this.responseText === "string") parseJsonText(this.responseText, this.responseURL || location.href);
          let bytes;
          if (rt === "arraybuffer" && this.response) bytes = new Uint8Array(this.response, 0, Math.min(512, this.response.byteLength));
          else if ((rt === "" || rt === "text") && typeof this.responseText === "string") {
            const t = this.responseText.slice(0, 512);
            bytes = Uint8Array.from(t, (c) => c.charCodeAt(0) & 255);
          } else if (rt === "blob" && this.response) {
            this.response.slice(0, 512).arrayBuffer().then((b) => {
              const e = sniffBytes(new Uint8Array(b));
              if (e) report({ url: abs2(this.responseURL || this.__mgUrl), ext: e, size: this.response.size, source: "xhr" });
            });
            return;
          }
          if (!bytes) return;
          const ext = sniffBytes(bytes);
          if (ext) report({ url: abs2(this.responseURL || this.__mgUrl), ext, size: this.response?.byteLength, source: "xhr" });
        } catch {
        }
      });
      return xhrOpen.apply(this, arguments);
    };
    const origCreate = URL.createObjectURL;
    URL.createObjectURL = function(obj) {
      const url = origCreate.apply(this, arguments);
      try {
        if (obj instanceof Blob && obj.size > 256) {
          obj.slice(0, 512).arrayBuffer().then((b) => {
            let ext = sniffBytes(new Uint8Array(b));
            if (!ext && /^model\//.test(obj.type)) ext = obj.type.includes("gltf-binary") ? "glb" : obj.type.split("/")[1].split("+")[0];
            if (ext) report({ url, ext, size: obj.size, source: "blob" });
          });
        }
      } catch {
      }
      return url;
    };
    try {
      const scenes = window.__meshgrabScenes = window.__meshgrabScenes || [];
      let dev = window.__THREE_DEVTOOLS__;
      if (!dev) {
        dev = window.__THREE_DEVTOOLS__ = new EventTarget();
      }
      dev.addEventListener?.("observe", (e) => {
        const o = e.detail;
        if (o && o.isScene && !scenes.includes(o)) scenes.push(o);
      });
      const MIN_TRIS = 10;
      const check = () => scenes.forEach((sc, i) => {
        let m = 0, t = 0;
        sc.traverseVisible((o) => {
          if (o.isMesh && !o.isSprite && o.geometry?.attributes?.position) {
            const g = o.geometry;
            const n = (g.index ? g.index.count : g.attributes.position.count) / 3;
            if (n > 0) {
              m++;
              t += n;
            }
          }
        });
        if (m && t >= MIN_TRIS) report({ url: "scene://" + i, ext: "glb", name: "scene-" + i + ".glb", label: "Live 3D scene \xB7 " + m + " meshes \xB7 " + Math.round(t).toLocaleString() + " tris", group: "scene-" + i, size: void 0, source: "scene" });
      });
      setInterval(() => {
        if (scenes.length && !document.hidden) check();
      }, 2500);
    } catch {
    }
  })();
})();
