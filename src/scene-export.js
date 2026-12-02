// Injected on demand into the page's MAIN world: exports a live three.js scene to GLB.
import { GLTFExporter } from 'three/examples/jsm/exporters/GLTFExporter.js';
(async () => {
  const req = window.__mgExportReq; delete window.__mgExportReq;
  if (!req) return;
  const url = 'scene://' + req.id;
  const hidden = [];
  try {
    const scene = window.__meshgrabScenes?.[req.id];
    if (!scene) throw new Error('scene not found (page reloaded?)');
    scene.traverse((o) => { if (o.visible && (o.isLine || o.isSprite || o.isLight || o.isCamera || /Helper$/.test(o.type || ''))) { hidden.push(o); o.visible = false; } });
    scene.updateMatrixWorld(true);
    const buf = await new GLTFExporter().parseAsync(scene, { binary: true, onlyVisible: true, maxTextureSize: Infinity });
    window.postMessage({ __meshgrab: 1, kind: 'sceneBlob', url, buffer: buf }, '*', [buf]);
  } catch (e) {
    window.postMessage({ __meshgrab: 1, kind: 'sceneError', url, error: String((e && e.message) || e) }, '*');
  } finally { hidden.forEach((o) => (o.visible = true)); }
})();
