(() => {
  // src/workers/upscale.js
  function lanczos(x) {
    if (x === 0) return 1;
    if (x <= -3 || x >= 3) return 0;
    const px = Math.PI * x;
    return 3 * Math.sin(px) * Math.sin(px / 3) / (px * px);
  }
  function contribs(n, m) {
    const scale = n / m, support = scale > 1 ? 3 * scale : 3, fs = scale > 1 ? scale : 1;
    const starts = new Int32Array(m), lens = new Int32Array(m), W = [];
    for (let i = 0; i < m; i++) {
      const c = (i + 0.5) * scale - 0.5;
      const lo = Math.max(0, Math.floor(c - support) + 1), hi = Math.min(n - 1, Math.ceil(c + support) - 1);
      const w = [];
      let sum = 0;
      for (let j = lo; j <= hi; j++) {
        const v = lanczos((j - c) / fs);
        w.push(v);
        sum += v;
      }
      for (let k = 0; k < w.length; k++) w[k] /= sum || 1;
      starts[i] = lo;
      lens[i] = w.length;
      W.push(Float32Array.from(w));
    }
    return { starts, lens, W };
  }
  function resize(src, sw, sh, dw, dh, progress) {
    const H = contribs(sw, dw), V = contribs(sh, dh);
    const tmp = new Uint8ClampedArray(dw * sh * 4);
    for (let y = 0; y < sh; y++) {
      const so = y * sw * 4, to = y * dw * 4;
      for (let x = 0; x < dw; x++) {
        const w = H.W[x], s0 = H.starts[x];
        let r = 0, g = 0, b = 0, a = 0;
        for (let k = 0; k < w.length; k++) {
          const p = so + (s0 + k) * 4, f = w[k];
          r += src[p] * f;
          g += src[p + 1] * f;
          b += src[p + 2] * f;
          a += src[p + 3] * f;
        }
        const o = to + x * 4;
        tmp[o] = r;
        tmp[o + 1] = g;
        tmp[o + 2] = b;
        tmp[o + 3] = a;
      }
      if ((y & 255) === 0) progress(0.45 * y / sh);
    }
    const out = new Uint8ClampedArray(dw * dh * 4);
    const accR = new Float32Array(dw), accG = new Float32Array(dw), accB = new Float32Array(dw), accA = new Float32Array(dw);
    for (let y = 0; y < dh; y++) {
      accR.fill(0);
      accG.fill(0);
      accB.fill(0);
      accA.fill(0);
      const w = V.W[y], s0 = V.starts[y];
      for (let k = 0; k < w.length; k++) {
        const f = w[k], ro = (s0 + k) * dw * 4;
        for (let x = 0; x < dw; x++) {
          const p = ro + x * 4;
          accR[x] += tmp[p] * f;
          accG[x] += tmp[p + 1] * f;
          accB[x] += tmp[p + 2] * f;
          accA[x] += tmp[p + 3] * f;
        }
      }
      const oo = y * dw * 4;
      for (let x = 0; x < dw; x++) {
        const o = oo + x * 4;
        out[o] = accR[x];
        out[o + 1] = accG[x];
        out[o + 2] = accB[x];
        out[o + 3] = accA[x];
      }
      if ((y & 255) === 0) progress(0.45 + 0.4 * y / dh);
    }
    return out;
  }
  function sharpen(d, w, h, amt, channels) {
    if (amt <= 0) return;
    const stride = w * 4;
    let prev = new Uint8ClampedArray(stride), cur = new Uint8ClampedArray(stride);
    for (let y = 0; y < h; y++) {
      const o = y * stride;
      cur.set(d.subarray(o, o + stride));
      const nxt = y + 1 < h ? y + 1 : y, no = nxt * stride;
      const up = y > 0 ? prev : cur;
      for (let x = 0; x < w; x++) {
        const xl = (x > 0 ? x - 1 : x) * 4, xr = (x < w - 1 ? x + 1 : x) * 4, c = x * 4;
        for (let k = 0; k < channels; k++) {
          const v = cur[c + k], lap = 4 * v - up[c + k] - d[no + c + k] - cur[xl + k] - cur[xr + k];
          d[o + c + k] = v + amt * 0.25 * lap;
        }
      }
      const t = prev;
      prev = cur;
      cur = t;
    }
  }
  function renormalize(d) {
    for (let i = 0; i < d.length; i += 4) {
      let x = d[i] / 127.5 - 1, y = d[i + 1] / 127.5 - 1, z = d[i + 2] / 127.5 - 1;
      const l = Math.hypot(x, y, z) || 1;
      x /= l;
      y /= l;
      z /= l;
      d[i] = (x + 1) * 127.5;
      d[i + 1] = (y + 1) * 127.5;
      d[i + 2] = (z + 1) * 127.5;
    }
  }
  self.onmessage = async (e) => {
    const { id, width, height, buffer, targetW, targetH, kind, sharpen: amt, format } = e.data;
    const prog = (p) => self.postMessage({ id, progress: p });
    try {
      let data = new Uint8ClampedArray(buffer), w = width, h = height;
      if (targetW !== w || targetH !== h) {
        data = resize(data, w, h, targetW, targetH, prog);
        w = targetW;
        h = targetH;
      }
      prog(0.88);
      if (kind === "normal") renormalize(data);
      else sharpen(data, w, h, amt, 3);
      prog(0.97);
      self.postMessage({ id, done: true, width: w, height: h, buffer: data.buffer }, [data.buffer]);
    } catch (err) {
      self.postMessage({ id, error: String(err && err.message || err) });
    }
  };
})();
