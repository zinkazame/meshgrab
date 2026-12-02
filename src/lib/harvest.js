// Pull model-file URLs (plus name / thumbnail / id) out of API JSON, e.g. a workspace list.
import { EXT_RE, extFromUrl } from './sniff.js';
const NAME_KEYS = ['name', 'title', 'prompt', 'filename', 'file_name', 'label', 'display_name'];
const THUMB_KEYS = ['thumbnail_url', 'thumbnailUrl', 'thumbnail', 'thumb', 'preview_url', 'previewUrl', 'preview', 'cover', 'cover_url', 'image', 'image_url', 'poster'];
const ID_KEYS = ['id', 'task_id', 'taskId', 'uuid', 'model_id', 'modelId', '_id', 'slug'];
const looksUrl = (s) => typeof s === 'string' && s.length > 6 && s.length < 4096 && !/\s/.test(s) && (/^(https?:)?\/\//i.test(s) || s[0] === '/');
function abs(s, base) { try { const u = new URL(s, base); return /^https?:$/.test(u.protocol) ? u.href : null; } catch { return null; } }
const modelUrl = (s, base) => (looksUrl(s) && EXT_RE.test(s) ? abs(s, base) : null);
const pick = (o, keys) => { for (const k of keys) { const v = o[k]; if ((typeof v === 'string' && v) || typeof v === 'number') return String(v); } };

export function harvest(root, base, limit = 300000) {
  const out = []; const seen = new Set(); let n = 0;
  const direct = (o) => {
    const r = [];
    const take = (k, v) => { const u = modelUrl(v, base); if (u) r.push([k, u]); };
    for (const [k, v] of Object.entries(o)) {
      if (typeof v === 'string') take(k, v);
      else if (Array.isArray(v)) { if (v.length <= 16) for (const x of v) { if (typeof x === 'string') take(k, x); else if (x && typeof x === 'object' && !Array.isArray(x)) for (const [k2, v2] of Object.entries(x)) if (typeof v2 === 'string') take(k2, v2); } }
      else if (v && typeof v === 'object') for (const [k2, v2] of Object.entries(v)) if (typeof v2 === 'string') take(k2, v2);
    }
    return r;
  };
  const visit = (o, depth, ctx) => {
    if (!o || typeof o !== 'object' || depth > 14 || ++n > limit) return;
    if (Array.isArray(o)) { for (const x of o) visit(x, depth + 1, ctx); return; }
    // inherit name / thumbnail / id from ancestors so deeply nested urls still get a title
    const own = { label: pick(o, NAME_KEYS), id: pick(o, ID_KEYS), thumb: pick(o, THUMB_KEYS) };
    const c = { label: own.label || ctx.label, id: own.id || ctx.id, thumb: own.thumb && looksUrl(own.thumb) ? own.thumb : ctx.thumb };
    const urls = direct(o);
    for (const [k, u] of urls) {
      if (seen.has(u)) continue; seen.add(u);
      out.push({ url: u, ext: extFromUrl(u) || k.toLowerCase(), label: c.label && c.label.length < 160 ? c.label : undefined, thumb: c.thumb ? abs(c.thumb, base) || undefined : undefined, group: String(c.id || c.label || '').slice(0, 120) || undefined });
    }
    for (const v of Object.values(o)) if (v && typeof v === 'object') visit(v, depth + 1, c);
  };
  visit(root, 0, {});
  return out;
}
