# MeshGrab — 3D Model Downloader & Converter

A Chrome / Edge extension that detects the 3D models a web page loads, lets you download them, convert between formats, upscale PBR textures to 4K/8K and export texture maps.

- **Download** GLB, glTF, OBJ, FBX, STL, 3MF, USDZ, PLY, DAE, 3DS, DRC, VRM models from any page, with a rendered preview of each model
- **Convert** to GLB · glTF · OBJ+MTL · FBX · STL · 3MF (units + up-axis options)
- **Upscale** textures to 2K / 4K / 8K (map-aware: normal maps stay valid)
- **Export maps**: base colour, normal (OpenGL/DirectX), roughness, metallic, AO, emissive, opacity, height
- **Paste links** to download models directly

---

## Install (2 minutes, no build needed)

The extension is **not on the Chrome Web Store**, so you install it as an *unpacked extension*. The ready-to-use extension lives in the **`extension/`** folder of this repository.

**Requirements:** Google Chrome 111+ (or Edge, Brave, Opera, Vivaldi or any other Chromium browser — same steps). Firefox and Safari are not supported.

### Step 1 — Get the files

Pick one:

**A. Download as ZIP (easiest)**
1. On the repository page click the green **Code** button → **Download ZIP**.
2. **Unzip** it (right-click → *Extract All* on Windows, double-click on macOS). Do not load it from inside the zip.

**B. Clone with git**
```bash
git clone https://github.com/zinkazame/meshgrab.git
```

### Step 2 — Load it in your browser

1. Open the extensions page:
   - Chrome / Brave / Opera / Vivaldi: type `chrome://extensions` in the address bar
   - Edge: type `edge://extensions`
2. Switch on **Developer mode** (toggle at the top right; in Edge it is at the bottom left).
3. Click **Load unpacked**.
4. Select the **`extension`** folder — the one that directly contains `manifest.json`.
   > ⚠️ Pick `meshgrab-main/extension` (or `meshgrab/extension`), **not** the repository's top-level folder. The top-level folder has no `manifest.json`, and Chrome will say *"Manifest file is missing or unreadable"*.
5. **MeshGrab** now appears in the list. Done.

### Step 3 — Pin it (recommended)

Click the puzzle-piece icon in the toolbar and pin **MeshGrab**, so its icon and the model-count badge are always visible.

### Updating later

- ZIP install: download the new ZIP, unzip, and either replace the old `extension` folder's contents or load the new one; then press the ⟳ reload button on the MeshGrab card at `chrome://extensions`.
- Git install: `git pull`, then press ⟳ on the MeshGrab card.

Your settings and cached previews are kept.

---

## How to use

1. **Open a page with a 3D model** (a model viewer, an asset library, your generator's workspace…). The toolbar badge shows how many models were detected.
2. **Click the MeshGrab icon.** Each model appears as a card with a preview image, its name, and one button per available format (`↓ GLB`, `↓ FBX`, …). Click one to download it into `Downloads/MeshGrab/`.
3. **Download all** (shown when there are 2+ models) saves every listed model in your preferred format.
4. **Paste links:** put one or more direct model URLs in the box and press **Download links** (Ctrl/⌘+Enter also works).
5. **Convert / Textures…** opens the **Workbench** in a new tab:
   - **Model** – 3D viewer (wireframe, clay, background, auto-rotate) and model statistics
   - **Convert** – choose one or several output formats, units and up-axis → *Convert & download*
   - **Textures** – pick 2K/4K/8K and *Upscale all textures* (or one at a time)
   - **Maps** – choose which PBR maps to export; get a ZIP of PNG/JPG files
   - You can also open local files (drag & drop, including `.mtl`/textures/`.bin`) or paste a link in the workbench.

**The page was already open before you installed MeshGrab?** Press **⟳ Reload tab** in the popup (or reload the page yourself) so everything the page loads is captured.

### What gets detected

| Layer | Catches |
|---|---|
| Network | files with model extensions / `model/*` MIME types |
| Page scripts | `fetch` / XHR / Blob URLs, even extension-less ones (file header is sniffed) |
| API responses | model URLs inside JSON, e.g. a workspace list (shown with name + thumbnail) |
| Page history | models the page loaded before the extension attached |
| Live three.js scenes | exported to GLB on demand (scenes under 10 triangles, such as UI icons, are ignored) |
| DOM | `<model-viewer>`, links, `<a-asset-item>` |

---

## Permissions — why they are needed

| Permission | Used for |
|---|---|
| `webRequest` | spotting model files in the page's network traffic |
| `scripting` | attaching to tabs that were open before install; exporting live scenes |
| `downloads` | saving models into `Downloads/MeshGrab` |
| `storage` | the per-tab detected list and cached previews |
| `tabs` | reading the active tab for the popup |
| `<all_urls>` | detecting and fetching models on whichever site you use |

Everything runs locally in your browser. Nothing is uploaded anywhere and there is no analytics.

---

## Troubleshooting

| Problem | Fix |
|---|---|
| *"Manifest file is missing or unreadable"* when loading | You selected the wrong folder. Select the **`extension`** folder (it contains `manifest.json`). If you downloaded a ZIP, unzip it first. |
| *"Load unpacked" button is missing* | Turn on **Developer mode** (top-right toggle). Some managed/work browsers block unpacked extensions — use a personal profile. |
| Extension loads but popup says "No 3D models detected" | Open/rotate the model on the page, then press **↻**. If the page was open before installing, press **⟳ Reload tab**. |
| A model's download button does nothing / HTTP 403 | The site's link may be signed and expired or require login — reload the page and try again. |
| Preview shows a ◆ placeholder | Preview isn't available for that file (USDZ, files > 80 MB, or not parseable). Download and the workbench still work. Hover the card to see the reason. |
| 8K upscaling fails | Lower the target to 4K; 8K textures need ~1 GB of RAM each. |
| Seeing "Errors" on the extension card | Click **Errors** / **Service worker** → *Inspect* to see the console, and open an issue with the message. |
| Not working on `chrome://` pages, the Web Store or PDFs | Browsers block extensions on those pages. |

---

## Limitations

- Live-scene capture only works for pages using **three.js** (not other engines); encrypted/proprietary streams (e.g. Sketchfab) and server-side-gated downloads can't be read.
- Upscaling is Lanczos‑3 resampling plus sharpening — not generative AI super-resolution.
- OBJ / FBX / STL / 3MF are static-mesh exports (no skinning/animation); use GLB/glTF to keep those.
- KTX2/Basis-compressed glTF textures are not decoded.
- Only download models you have the right to use.

---

## For developers

The `extension/` folder is the **built output** and is committed so the repo works without a build. To change the code:

```bash
git clone https://github.com/zinkazame/meshgrab.git && cd meshgrab
npm install
npm run build        # bundles src/ + static/ into extension/
```

Then press ⟳ on the extension card to reload it.

```
src/        background service worker, content scripts, popup, workbench, exporters, upscaler
static/     manifest.json, HTML, CSS
icons/      toolbar icons
extension/  built, ready-to-load extension (generated by `npm run build`)
```

Built with [three.js](https://threejs.org), [fflate](https://github.com/101arrowz/fflate) and esbuild.
