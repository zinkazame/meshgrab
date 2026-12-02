# MeshGrab — 3D Model Downloader & Converter (Chrome / Edge, Manifest V3)

## Install
1. `chrome://extensions` → enable **Developer mode** → **Load unpacked** → select the `dist/` folder (or unzip `meshgrab-extension.zip`).
2. Browse to a page with a 3D viewer. The toolbar badge counts detected models. Click the icon to list them.

## What it does
- **Detects** models via network headers (`.glb .gltf .obj .fbx .stl .3mf .usdz .ply .dae .3ds .drc .vrm`, `model/*` MIME), page `fetch`/XHR payload sniffing (works for extension-less URLs),
  `blob:` URLs, `<model-viewer>`, `<a-asset-item>` and links.
- **Downloads** the original file (incl. in-page blob URLs).
- **Workbench** (Convert / Textures / Maps): viewer, GLB·glTF·OBJ+MTL·FBX(binary)·STL(binary)·3MF export, unit & up-axis, texture upscaling to 2K/4K/8K,
  PBR map export (base colour, normal [GL/DX], roughness, metallic, AO, emissive, opacity, height; packed ORM split to greyscale).

## Detection layers (why it catches workspace models)
1. **API harvesting** – JSON responses (fetch/XHR) are scanned for model URLs; workspace lists show up as cards with name, thumbnail and every format (GLB/FBX/OBJ/USDZ…).
2. **Network + byte sniffing** – by extension/MIME, plus a peek at the first bytes of extension-less downloads (also covers Web Workers).
3. **Page history** – Resource Timing replay finds models the page loaded before the extension attached; use **⟳ Reload tab** for a clean capture.
4. **Live three.js scenes** – exported to GLB on demand (shown as “Live 3D scene”).
5. **Previews** – every entry in the popup gets a small rendered thumbnail of the actual model (cached locally), so you can tell models apart at a glance.
6. **Paste links** – popup box downloads direct links (type/filename resolved automatically); the workbench has a link loader too.

## Limits (be aware)
- Live-scene capture needs three.js (not Babylon/PlayCanvas custom engines); encrypted/proprietary streams (e.g. Sketchfab) and server-side-gated downloads can't be read. Expired signed links won't download.
- Upscaling is Lanczos‑3 + sharpening with map-aware handling — not generative AI super‑resolution.
- OBJ/FBX/STL/3MF are static-mesh exports (no skinning/animation); use GLB/glTF to keep those.
- KTX2/Basis-compressed glTF textures are not decoded. Only download models you have the right to use.

## Build from source
`npm i && node build.mjs`
