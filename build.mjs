import { build } from 'esbuild';
import fs from 'node:fs';
import path from 'node:path';
const out = 'extension';
fs.rmSync(out, { recursive: true, force: true }); fs.mkdirSync(out + '/draco', { recursive: true });
const common = { bundle: true, minify: false, sourcemap: false, target: 'chrome110', logLevel: 'warning' };
await build({ ...common, entryPoints: { background: 'src/background.js' }, outdir: out, format: 'esm' });
for (const e of ['content', 'injected', 'popup', 'workbench', 'scene-export']) await build({ ...common, entryPoints: { [e]: `src/${e}.js` }, outdir: out, format: 'iife' });
await build({ ...common, entryPoints: { 'upscale-worker': 'src/workers/upscale.js' }, outdir: out, format: 'iife' });
for (const f of fs.readdirSync('static')) fs.cpSync(path.join('static', f), path.join(out, f), { recursive: true });
fs.cpSync('icons', out + '/icons', { recursive: true });
// Draco: ship decoder + a static worker file (blob: workers are blocked by MV3's extension CSP)
const dr = 'node_modules/three/examples/jsm/libs/draco/';
fs.copyFileSync(dr + 'draco_decoder.wasm', out + '/draco/draco_decoder.wasm');
const src = fs.readFileSync('node_modules/three/examples/jsm/loaders/DRACOLoader.js', 'utf8');
const i0 = src.indexOf('function DRACOWorker()'); const body = src.slice(src.indexOf('{', i0) + 1, src.lastIndexOf('export {')).trim().replace(/}\s*$/, '');
fs.writeFileSync(out + '/draco-worker.js', fs.readFileSync(dr + 'draco_wasm_wrapper.js', 'utf8') + '\n' + body);
console.log('built', fs.readdirSync(out).join(' '));
