<p align="center"><strong>English</strong> | <a href="README.zh-CN.md">简体中文</a></p>

<p align="center">
  <img src="docs/images/header.en.svg" alt="LayoutSculpt · 造个家 · Turn floor plans into interactive 3D homes with AI" width="100%" />
</p>

<p align="center">
  <a href="#quickstart"><img src="docs/images/en/quickstart.svg" width="50%" alt="Quick start" /></a><a href="docs/README.en.md"><img src="docs/images/en/guide.svg" width="50%" alt="Documentation" /></a><br />
  <a href="#workflow"><img src="docs/images/en/nav-plan.svg" width="20%" alt="Floor plans" /></a><a href="#white-model"><img src="docs/images/en/nav-tour.svg" width="20%" alt="Room tours" /></a><a href="#furniture"><img src="docs/images/en/nav-furniture.svg" width="20%" alt="Furniture" /></a><a href="#connections"><img src="docs/images/en/nav-ai.svg" width="20%" alt="AI setup" /></a><a href="#gaussian"><img src="docs/images/en/nav-gaussian.svg" width="20%" alt="Gaussian splats" /></a>
</p>

**LayoutSculpt** is an open-source AI home design app that runs on your computer. Upload a floor plan, check the rooms and doorways, then walk through the space or start moving furniture and changing finishes. Export the edited scene as a GLB file.

For a first look, open **Sample home**. Rotate the model, switch the lighting, and try **Top view**. You can explore the sample before connecting an AI service.

The workspace opens in Simplified Chinese by default. Choose **EN** or **中文** in the header to switch languages. The browser remembers your choice. You can search built-in furniture and finishes in either language. Built-in furniture names follow the interface language. Names you enter and names supplied by asset authors keep their original spelling. Switching languages preserves your drafts.

New AI tasks use your original instructions and the selected output language. Resuming a task keeps its original language. If an older project lacks the structure data needed to resume, start a new task from the original floor plan.

<a id="preview"></a><a id="workspace"></a>

## 01 / Explore the Forest Courtyard sample home

<p align="center">
  <a href="docs/images/en/showcase.gif">
    <picture>
      <source media="(prefers-reduced-motion: reduce)" srcset="docs/images/en/workbench.webp" />
      <img src="docs/images/en/showcase.gif" alt="Rotate the sample home, change the lighting, and inspect the terrace and overhead layout" width="100%" />
    </picture>
  </a>
</p>

<p align="center"><sub>An original sample home · 93.2 m² · 7 zones<br />See the same model in daylight, at sunset, and at night. Choose Rooms to jump to the garden terrace, living room, or main bedroom.</sub></p>

<a id="workflow"></a>

## 02 / Turn a floor plan into a 3D home

Open **New project**, choose a mode, and upload a PNG, JPEG, or WebP floor plan up to 20 MB. Select an image-capable model to read the plan, check the structure, and build the scene. To review the walls and openings yourself, choose **Review plan first** and click **Read floor plan**. The workflow pauses once, just before 3D modeling.

| Project mode | What you can do |
| --- | --- |
| **Room tour** | Compare a simplified 3D model with the drawing or look around from inside a room. Generate photorealistic panoramas for one room or the whole home. |
| **Editable 3D model** | Edit the layout, furniture, and materials in 3D, then save the project or export a GLB. |

**What can I do while the model loads?** In the default **Automatic** mode, LayoutSculpt builds the structure and plans the furniture in parallel. If the structure finishes first, rotate the draft to inspect the walls, doors, and windows against the drawing. The furnished scene appears automatically when ready.

If a room lacks essential furniture, the planner tries to fill the gaps and checks door swings and walking space. You can open the model even if some items are still missing. Choose **Continue furnishing** to try another furnishing pass in a new version while keeping the original project and draft.

**How do I export my edits?** Open **Deliverables** and click **Update and export package** to rebuild and download the package. The preview stays on the original version until you click **Open new version**. From there, inspect the updated model, download individual files, or export a rendered image.

Report headings, drawing titles and furniture list columns follow your interface language. Project names, room names and saved design notes retain their original wording. You can import a package exported in either language.

<p align="center">
  <a href="docs/images/en/recognition.gif">
    <picture>
      <source media="(prefers-reduced-motion: reduce)" srcset="docs/images/en/recognition-poster.webp" />
      <img src="docs/images/en/recognition.gif" alt="Follow a three-bedroom floor plan through wall, door, and window segmentation, open passage detection, and 3D modeling" width="100%" />
    </picture>
  </a>
</p>

The demo follows a single synthetic three-bedroom plan through the full workflow. Open **Original plan → Overlay** to compare the final walls and openings with the drawing. Short magenta dashes mark doorless passages. Toggle **Local wall, door, and window segmentation** to see the optional local model’s pixel predictions for walls, doors, and windows. The detailed recognition step identifies open passages from the source drawing.

During detailed recognition with DeepSeek, LayoutSculpt combines local segmentation with the source image to align walls, doors, and windows. For pale walls, it checks the contrast on both sides. If the evidence is weak, it skips the adjustment and flags the area for review. The first detailed run downloads [LayoutLens v0.2.0](https://github.com/Li-Rui-Zhe/LayoutLens/releases/tag/v0.2.0) (93.2 MiB) and installs inference dependencies as needed. If setup fails, the configured AI service can still read the plan. [Offline setup and automatic download settings](docs/getting-started.en.md#local-wall-door-and-window-recognition)

If the download fails, open **AI connections → LayoutLens**. Check your network or proxy and click **Retry download**. For manual setup, click **Download from GitHub**, save `LayoutLens.onnx`, then select it with **Import file**. Once the status reads **Ready**, the next detailed run will use the model. Set `STUDIO_FLOORPLAN_AUTO_INSTALL=0` to disable automatic installation or `STUDIO_FLOORPLAN_DEVICE=cpu` to use the CPU explicitly.

[Detailed recognition and overlays →](docs/source-evidence-recognition.en.md) · [Full generation workflow →](docs/ai-pipeline-design.en.md)

<a id="white-model"></a>

## 03 / Check the white model and render panoramas

**The white model is a simplified 3D draft for checking the layout.** Its furniture and materials make it easier to judge room proportions, furniture placement, and walking space. Choose an interior style and generate a panorama to see finishes, colors, and lighting.

Open **Whole home → Compare with plan**. Choose **Top view** to inspect walls and openings from directly above, or drag to rotate the model. The example below uses the floor plan included in this repository.

<p align="center">
  <a href="docs/images/en/white-model.gif">
    <picture>
      <source media="(prefers-reduced-motion: reduce)" srcset="docs/images/en/white-model-poster.webp" />
      <img src="docs/images/en/white-model.gif" alt="Compare the source plan with the white model from above and rotate the model to inspect the rooms" width="100%" />
    </picture>
  </a>
</p>

Choose **Interior white model** to step inside a room. For a photorealistic view, select **Whole-home style** and generate a single room or the whole home. For each viewpoint, the app prepares a white model image and a matching furniture guide so the image model can locate sofas, beds, doors, and windows.

While the white model is building, click **Stop generation** in the progress bar and **Resume generation** when ready. During panorama generation, **Stop generation** stops the active and queued rooms in this project and keeps completed panoramas. Choose **Cancel queued rooms only** to let the current room finish and clear the waiting rooms.

Panoramas and still images share a queue on your computer. While another project is rendering, you can queue a whole home. The single-room button becomes available when the queue clears. To restart all paused queues, click **Resume panoramas for all projects**.

To move furniture, click **Edit layout**, make your changes, then choose **Save and return to tour**. The app compares each room in the updated white model with the saved panoramas. Click **Update affected panoramas** to regenerate only the affected rooms.

[Room tours and photorealistic panoramas →](docs/room-tour.en.md)

<a id="furniture"></a>

## 04 / Pick furniture and try a different style in place

<p align="center">
  <a href="docs/images/en/furniture.gif">
    <picture>
      <source media="(prefers-reduced-motion: reduce)" srcset="docs/images/en/furniture-poster.webp" />
      <img src="docs/images/en/furniture.gif" alt="Rotate a reclining sofa, a double bed with storage, and a sink cabinet in the library" width="100%" />
    </picture>
  </a>
</p>

<p align="center"><sub>Inspect the sofa in profile, the drawers under the bed, and the sink layout on the countertop.</sub></p>

In **Edit layout**, select an object in 2D or 3D and drag it into place. Click again at the same spot to cycle through overlapping objects. Your selection carries over when you switch views.

The library includes **115 designs across 55 furniture categories and 10 space types**. Filter by use, style, or dimensions, then rotate a piece before placing it. The collection includes sofa beds, storage beds, slim shoe cabinets, and Windsor chairs. In **3D design**, select a piece and click **Change style** to see whether a replacement fits. You can undo or redo a confirmed swap.

Open **Asset library → 3D models → White model templates** to browse 30 common shapes or search all **76 white model templates**. Room tours match templates by function and shape. Two double beds with different finishes can share an outline, while oval and square dining tables keep their distinct shapes.

When you open the same project in 3D design, the app previews library pieces based on function, room, mounting method, and size. It keeps the original shape if no suitable match is available. To include a specific design in the GLB, select the piece, click **Change style**, confirm the replacement, and click **Rebuild 3D model**.

<details>
<summary><strong>See the 18 new furniture designs</strong></summary>

![Sofas, beds, dining sets, storage units, and kitchen furniture added in collection 3.5](docs/images/en/furniture-collection.webp)

The folding table has one leaf open. Sofa beds and recliners appear folded. Leave enough room to open them when you plan the layout.

</details>

[Furniture library and modeling notes (Chinese) →](assets/furniture/README.md#%E5%BD%93%E5%89%8D%E7%9B%AE%E5%BD%95) · [Choosing and swapping furniture (Chinese) →](docs/furniture-selection-and-replacement.md)

<a id="materials"></a>

## 05 / Compare wall finishes, floors, and interior views

<p align="center">
  <a href="docs/images/en/materials.gif">
    <picture>
      <source media="(prefers-reduced-motion: reduce)" srcset="docs/images/en/materials-poster.webp" />
      <img src="docs/images/en/materials.gif" alt="Change a wall finish, try new flooring in the living room, and restore the original" width="100%" />
    </picture>
  </a>
</p>

<p align="center"><sub>Try wall and floor finishes across the home or in a single room.<br />Click a swatch to preview a material, compare it with another, or restore the original.</sub></p>

Apply a finish to an individual wall or change the flooring in one room. Save your edits as a new version to include those materials in the exported GLB. The library also includes **17 architectural components and 6 light fixtures**.

[Creating wall and floor finishes (Chinese) →](docs/surface-creation.md) · [Architectural components and balcony enclosures (Chinese) →](docs/balcony-boundaries.md)

<a id="interior-images"></a>

### Render a still image from a 3D view

In the design preview, click **Render view**. You can also enter **Walk mode**, choose a viewpoint, and click **Render this view**. Describe the lighting, materials, and everyday details you want to see. The app uses ImageGen through local Codex and saves the result in **My renders**, where you can download it or compare it with the original 3D view side by side.

[Interior image workspace guide (Chinese)](docs/interior-image-workspace.md)

<a id="diy"></a>

## 06 / Build furniture from a template

<p align="center">
  <a href="docs/images/en/diy.gif">
    <picture>
      <source media="(prefers-reduced-motion: reduce)" srcset="docs/images/en/diy-poster.webp" />
      <img src="docs/images/en/diy.gif" alt="Choose an entryway cabinet, apply light oak, rotate the piece, and undo the edit" width="100%" />
    </picture>
  </a>
</p>

<p align="center"><sub>Choose a template · Change the finish · Rotate the piece · Undo an edit<br />This demo shows manual editing. You can follow it without an AI connection.</sub></p>

Start with a template or a blank design, or describe an idea to AI to get editable furniture parts. Adjust dimensions, position, shape, and materials. Click **Save asset** to reuse the piece in different homes, or **Save as new asset** to keep both designs.

You can work on another piece while generation runs and check progress later in **My assets**. Restore items you removed by mistake from **Recently removed assets**.

[Working with furniture and assets →](docs/design-workflows.en.md) · [Choosing and swapping furniture (Chinese) →](docs/furniture-selection-and-replacement.md)

<a id="connections"></a>

## 07 / Connect an AI service and choose a default model

<p align="center">
  <a href="docs/images/en/ai-connections.gif">
    <picture>
      <source media="(prefers-reduced-motion: reduce)" srcset="docs/images/en/ai-connections-poster.webp" />
      <img src="docs/images/en/ai-connections.gif" alt="Review the saved model, change the selection, save it, and open the Codex settings" width="100%" />
    </picture>
  </a>
</p>

<p align="center"><sub>Check the saved provider, model, and key status before applying a new selection.<br />The demo uses a sample configuration with placeholder credentials and makes no AI generation requests.</sub></p>

Connect the **official DeepSeek API**, reuse your local Codex CLI, or set up a separate Codex environment for this project. Floor plan recognition and design from reference images require a model that accepts images. Text models can create furniture and wall or floor finishes from descriptions. Photorealistic panoramas and interior stills also require ImageGen access through local Codex.

For your first DeepSeek connection, enter your API key and click **Connect and use DeepSeek API**. The workspace checks for a local Codex CLI first and reuses your sign-in. It offers a separate project environment only if the CLI is missing or incompatible. Click **Save and use** to apply a change to the default model.

[AI connections and model selection →](docs/ai-connections.en.md)

<a id="gaussian"></a>

## 08 / Turn a furniture photo into a 3D asset

<p align="center">
  <a href="docs/images/en/gaussian.gif">
    <picture>
      <source media="(prefers-reduced-motion: reduce)" srcset="docs/images/en/gaussian-poster.webp" />
      <img src="docs/images/en/gaussian.gif" alt="Rotate the teal armchair, set its placement height, and browse saved pieces in the history panel" width="100%" />
    </picture>
  </a>
</p>

<p align="center"><sub>A teal armchair reconstructed from one photo · Drag to inspect the details and save the result to your history.</sub></p>

Open **DIY → Gaussian splatting**. Rotate the sample armchair or view it full screen. You can try the sample and import SPLAT or 3DGS PLY files before installing the optional AI models.

1. After installing the models below, select **Single photo** and drop in a JPG, PNG, or WebP photo up to 20 MB. Use a three-quarter view with some space around the entire piece.
2. The progress bar shows the current processing stage and elapsed time. You can cancel at any time. The app maps visible textures from the photo onto the reconstructed surface. Rotate the result to check the back and any hidden parts the model had to infer.
3. Click the number beside **Placement height** and enter the real height in centimeters. The default is 80 cm. Click **Save and add to furniture library** to place the piece in a floor plan, or export a SPLAT file.

Placement limits the height to 2–300 cm and scales the piece down proportionally if its width or depth exceeds 6 m. SPLAT export uses the height you entered.

The app automatically saves generated pieces and reference photos to **History** in the current browser for this site address. Reopening the workspace restores the last saved piece. Click **Save changes** after manual edits and export your models before clearing site data.

<details>
<summary><strong>First-time setup for single-photo reconstruction on the CPU</strong></summary>

Complete the [quick start](#quickstart) first. From the project folder, run the commands for your platform. The installer downloads and verifies about 3.6 GB of weights in the `furniture-model/` folder under your data directory.

**macOS / Linux**

```bash
.venv/bin/python -m pip install -r backend/requirements-gaussian-single.txt
.venv/bin/python scripts/setup_gaussian.py
```

**Windows / PowerShell**

```powershell
.\.venv\Scripts\python.exe -m pip install -r backend/requirements-gaussian-single.txt
.\.venv\Scripts\python.exe scripts/setup_gaussian.py
```

The app isolates the subject using transparency, background color, or BiRefNet, then reconstructs the surface with an [ONNX conversion](https://huggingface.co/Heliosoph/triposr-onnx) of [TripoSR](https://github.com/VAST-AI-Research/TripoSR). The Gaussian preview and the library mesh share the same vertices.

</details>

<details>
<summary><strong>Multi-view reconstruction and AI refinement</strong></summary>

Move around the furniture at a steady height and distance. Upload a video or 8–48 photos named in shooting order. For local camera alignment with COLMAP, use the appropriate Python interpreter above to run `-m pip install -r backend/requirements-gaussian.txt`. If alignment fails or the optional dependencies are missing, the browser tries to reconstruct the shape from silhouettes. A plain background works best. Glass, reflections, and hidden recesses are harder to reconstruct.

To refine a result, enter feedback and click **Refine with AI**. DeepSeek or Codex uses the reconstruction metrics and your feedback to choose a strategy. The app reprocesses the original frames locally. Set the placement height for each version independently, then compare and save.

</details>

---

<a id="quickstart"></a>

## Quick start

You’ll need **Node.js 22.12+, pnpm, Python 3.11+**, and a browser with WebGL. Configure your AI provider in the app.

The commands below clone the repository over SSH. For HTTPS, use `https://github.com/Li-Rui-Zhe/LayoutSculpt.git` as the clone URL.

<details open>
<summary><strong>Windows / PowerShell</strong></summary>

```powershell
git clone git@github.com:Li-Rui-Zhe/LayoutSculpt.git D:\LayoutSculpt
cd D:\LayoutSculpt
pnpm install --frozen-lockfile
python -m venv .venv
.\.venv\Scripts\python.exe -m pip install -r backend/requirements-dev.txt
pnpm build
pnpm start
```

</details>

<details>
<summary><strong>macOS / Terminal</strong></summary>

```sh
git clone git@github.com:Li-Rui-Zhe/LayoutSculpt.git
cd LayoutSculpt
pnpm install --frozen-lockfile
python3 -m venv .venv
.venv/bin/python -m pip install -r backend/requirements-dev.txt
pnpm build
pnpm start
```

Create the virtual environment on the Mac you’ll use and run startup commands from the project root. If your Intel Mac needs to build cryptography dependencies from source, follow the [macOS setup notes](docs/getting-started.en.md#intel-mac).

</details>

Open the **[local workspace](http://127.0.0.1:8000/)**. After installing dependencies and building the app, Windows users can also double-click the `.cmd` launcher in the project root.

For development, run `pnpm dev:all`. The frontend uses port `5173` and the API uses `8000`. See the [setup guide](docs/getting-started.en.md) for ports, the CLI, proxies, configuration, and backups.

On later visits, run `pnpm start`. Rebuild with `pnpm build` after changing the frontend. The [API docs](http://127.0.0.1:8000/docs) are available while the local service is running.

<a id="development"></a>

## Explore further

| What you want to do | Where to start |
| :--- | :--- |
| Set up the environment, connect AI, or troubleshoot startup | [Getting started](docs/getting-started.en.md) / [AI setup](docs/ai-connections.en.md) |
| Edit rooms, furniture, openings, and materials | [Design workflows](docs/design-workflows.en.md) / [Live 3D editing](docs/live-3d-editing.en.md) |
| Understand the implementation, checks, and recovery | [Workflow design](docs/ai-pipeline-design.en.md) / [Testing (Chinese)](docs/testing.md) |
| Contribute code, maintain assets, or update docs | [Contributing](CONTRIBUTING.md) / [Source and assets (Chinese)](docs/repository.md) |

The frontend uses React and Three.js. FastAPI and Pydantic handle the API and validation. LangGraph and SQLite save floor plan progress, while asynchronous Python tasks handle furniture, materials, and local reviews. [Pipeline and code map](docs/ai-pipeline-design.en.md) · [Documentation index](docs/README.en.md)

Run the following checks from the project root. Browser tests use isolated project data and simulated AI responses. Windows uses Edge by default. On macOS, run `pnpm exec playwright install chromium` before your first browser test.

```sh
pnpm test:backend
pnpm test:frontend
pnpm build
pnpm test:prelaunch
```

## Feedback and license

For questions and feature requests, [open an issue](https://github.com/Li-Rui-Zhe/LayoutSculpt/issues). To report a vulnerability privately, see the [security policy](SECURITY.md).

Project files live on your computer. AI features may send images and relevant context to the configured service. Remove keys, login details, and private data before sharing screenshots or reports.

The project code is licensed under the [Apache License 2.0](LICENSE) with attribution in [NOTICE](NOTICE). See [third-party models, uses, and licenses](THIRD_PARTY_MODELS.md) for local inference weights and training datasets.

<p align="center">
  <a href="https://hub.xerj.org/contributors/Li-Rui-Zhe"><img src="https://hub.xerj.org/contributors/Li-Rui-Zhe/badge.svg" alt="XERJ Corpus Hub contributor" /></a>
</p>

<p align="center"><a href="#preview">Back to the sample home ↑</a> · <a href="docs/README.en.md">Documentation</a> · <a href="CONTRIBUTING.md">Contribute</a></p>
