[LayoutSculpt](../README.md) / [Documentation](README.en.md) · [简体中文](getting-started.md)

# Getting started

[Install and start](#install-and-start) · [Connect AI](#connect-ai) · [Development](#development) · [Backups](#backups) · [LayoutLens](#local-wall-door-and-window-recognition)

## Requirements

| Component | What you need |
| --- | --- |
| Node.js and pnpm | Node.js 22.12 or newer. Use pnpm with the checked-in lockfile. |
| Python | 3.11 or newer. The pinned environment was verified on Windows with Python 3.13.5. |
| AI | A signed-in Codex CLI or a DeepSeek API connection. Reading a floor plan requires image input. |
| Browser | A WebGL browser. Browser tests default to Edge on Windows and Playwright Chromium on macOS. |

You can reuse a local Codex installation or set up a separate CLI, configuration and login for this project. Blender is optional for offline work on furniture source files.

## Install and start

### Windows PowerShell

```powershell
git clone git@github.com:Li-Rui-Zhe/LayoutSculpt.git D:\LayoutSculpt
cd D:\LayoutSculpt
pnpm install --frozen-lockfile
python -m venv .venv
.\.venv\Scripts\python.exe -m pip install -r backend/requirements-dev.txt
pnpm build
pnpm start
```

On Windows with Python 3.13.5, use `backend/requirements.lock.txt` to reproduce the pinned environment. On other platforms use the development requirements and run the tests.

After installation, double-click **启动工作台.cmd** to check the installation and open the workspace. The launcher reuses a running instance of this project. Its window closes after startup and the service keeps running. On failure it offers a retry and a log shortcut. You can also run `pnpm launch` with Python's Tk component installed.

### macOS

Create the virtual environment inside a fresh checkout on the Mac.

```sh
git clone git@github.com:Li-Rui-Zhe/LayoutSculpt.git
cd LayoutSculpt
pnpm install --frozen-lockfile
python3 -m venv .venv
.venv/bin/python -m pip install -r backend/requirements-dev.txt
pnpm build
pnpm start
```

<a id="intel-mac"></a>

**Intel Mac** — If pip builds `cryptography` from source, install Command Line Tools, Rust and OpenSSL 3. If discovery fails, set `OPENSSL_DIR` in this terminal to the installation directory containing `include/openssl` and `lib`, then repeat the pip command.

The launcher prefers the project’s `.venv` and falls back to `python3` on macOS. It looks for Codex using `CODEX_CMD`, PATH and common Homebrew paths. Set an absolute CLI path in `.env` if needed. Run `pnpm exec playwright install chromium` before browser tests on macOS.

### Open the workspace

Open [the workspace](http://127.0.0.1:8000/) or the [local API documentation](http://127.0.0.1:8000/docs). A single FastAPI process serves the built frontend and the API on loopback. Run `pnpm start --no-browser` to skip opening the browser. Rebuild after frontend changes. Ctrl+C stops the instance started by that command. A reused instance keeps running.

Choose **EN** in the header to switch from the default Simplified Chinese interface. Choose **中文** to switch back. Your browser remembers the selection. Built-in assets are searchable in either language, for example `standing desk` and `升降办公桌`. Project names, design notes and submitted jobs retain their original text.

## Connect AI

Open **AI settings**, connect DeepSeek API or Codex, choose a model and save it for new jobs. The page shows the saved provider, model and masked key status. Leave the key blank to keep a saved DeepSeek key. Text models can create furniture without a reference image and design finishes. See [AI settings](ai-connections.en.md) for image support, login and recovery.

## Development

```sh
pnpm dev:all
```

The [frontend](http://127.0.0.1:5173/) uses port 5173 and the [API](http://127.0.0.1:8000/) uses 8000. You can also run `pnpm dev` and `pnpm dev:api` in separate terminals. Choose one backend startup method at a time.

If 5173 is occupied, set `STUDIO_FRONTEND_PORT=5176` in the project's `.env` and restart both processes. Vite, the launcher and the API's write-origin checks must agree on this port. Passing only `--port` will leave them out of sync. Save unsynced drafts before switching ports because browser storage is origin-specific.

Startup checks the project and data directory before reusing an instance. If another application or an older version occupies the port, check `data/logs/` or run `pnpm start --check` to inspect it. Rechecking connectivity in the UI preserves edits and avoids replaying writes. This workspace is designed for one local user. The service identity check only prevents accidental connections.

### Configuration

Use **AI settings** for provider selection. To override environment options, copy the example locally if you do not already have a configuration.

```powershell
Copy-Item .env.example .env
```

| Variable | Default and purpose |
| --- | --- |
| `CODEX_CMD` | Optional path to the CLI. Defaults to PATH lookup. |
| `CODEX_MODEL` | Optional model preference for this project. |
| `CODEX_EFFORT` | `medium`, adjusted to the model's capabilities. |
| `CODEX_TIMEOUT_SECONDS` | `1800` per AI stage, including corrections and reconnects. Use `0` for unlimited time. |
| `AI_REVIEW_TIMEOUT_SECONDS` | `300` for optional AI review, capped by the stage budget. |
| `AI_CACHE_ENABLED` | `true` reuses exact matches that pass current validation. |
| `MODEL_TIMEOUT_SECONDS` | `180` for local model construction. |
| `JOB_CONCURRENCY` | `2` concurrent jobs. |
| `STUDIO_FRONTEND_PORT` | `5173` for the development frontend. |
| `STUDIO_DATA_DIR` | Project `data/` or another local directory. |

On Windows, CLI subprocesses inherit the enabled manual system proxy when `HTTP_PROXY`, `HTTPS_PROXY` and `ALL_PROXY` are unset. Restart after changing proxy settings. Keep `.env`, login files and API keys outside Git.

Refresh the live model list if necessary. Resuming a failed job uses its original settings. Changing model or reasoning effort creates a separate version.

## Backups

Before upgrading, stop the service and back up the whole data directory and `.env`. Restore the whole directory with the service stopped to keep the database and checkpoints together. Save browser drafts as versions first. Exclude custom data locations from Git.

In **Help**, open the local data and backup section to check usage or schedule a backup or restore at next startup. Data upgrades trigger a backup before migration. Restore checks file digests and saves the current state first. The workspace keeps the latest three backups plus the active restore source. Backups in `data/backups/` exclude credentials, `.env` and unsynced browser drafts. Keep another copy on a separate disk.

Local backups include room tour and interior render history, reference images and generated images. Restoring a backup marks pending image requests as stopped. You can restart them manually. Restoring an older backup that predates gallery support preserves the current gallery.

The AI cache is checked every six hours and limited to 30 days and 512 MB. Clearing it can slow the next analysis. Project files, results and assets are retained. A failed startup data operation stops loading and records the cause in the logs. Developers should bump `DATA_VERSION` in `backend/app/data_maintenance.py` before changing persistent formats.

## Local wall, door and window recognition

Detailed recognition can run LayoutLens segmentation alongside the first image read. Open **Original → Overlay** to inspect local masks. Short magenta dashes mark doorless passages in the final plan. The app combines the full image with up to three crops. Strong outline disagreements can trigger a second look. With DeepSeek, even a one-axis disagreement can invalidate initial geometry if no openings agree, at least three conflict and at least three appear missing. The original evidence is retained for review. Select **Review plan first** for a single confirmation before conversion to 3D.

The [inference code](../backend/vendor/layoutlens/README.md) ships with the workspace. The first detailed run downloads [LayoutLens.onnx v0.2.0](https://github.com/Li-Rui-Zhe/LayoutLens/releases/download/v0.2.0/LayoutLens.onnx) (93.2 MiB) to `floorplan-model/` under the data directory. Dependencies may also be installed from PyPI. Python 3.13 is recommended for this environment.

If setup fails, the configured AI continues reading the plan. Open **AI settings → LayoutLens**, check the network or proxy and choose **Retry download**. Alternatively, choose **Download from GitHub**, then **Import file** and select `LayoutLens.onnx`. Once ready, the model is used on the next detailed run. To install in advance, run this command with the project Python from the repository root.

```sh
python -m backend.app.layoutlens_install
```

The default file is checked against SHA-256 `377f3bbbb1006da8682826688d0b569e9f1fbcaab422a961282faf4c54486884`. On mismatch a verified replacement is downloaded before the old file is backed up as `LayoutLens.*.bak`. A failed download preserves the existing file. Remove any old `.env` override pointing to `structure.onnx` to use the default.

| Setting | Behavior |
| --- | --- |
| `STUDIO_FLOORPLAN_AUTO_INSTALL=0` | Prepare the file and runtime yourself for offline use. |
| `STUDIO_FLOORPLAN_MODEL` | Absolute path to trusted custom weights outside the default location. The app skips automatic replacement and the official digest check for this file. |
| `STUDIO_FLOORPLAN_PYTHON` | Absolute path to a prepared Python interpreter. You manage its dependencies. |
| `STUDIO_FLOORPLAN_DEVICE=auto` | Tries CUDA, Core ML and CPU in order of availability. GPU failure retries on CPU in auto mode. Pin `cpu`, `coreml` or `cuda` if needed. |

The job's `source-alignment.json` records the weight name, version and actual device under `local_segmentation`. For manual setup, run the appropriate pair from the project root.

**Windows PowerShell**

```powershell
py -3.13 -m venv data\floorplan-runtime
.\data\floorplan-runtime\Scripts\python.exe -m pip install -r backend/requirements-floorplan.txt
```

**macOS and Linux**

```sh
python3.13 -m venv data/floorplan-runtime
data/floorplan-runtime/bin/python -m pip install -r backend/requirements-floorplan.txt
```

### Fine-tuning the M2-DA segmentation head on CPU

Check the licenses of the original weights and training data. The [upstream release](https://github.com/Chunling1/OpenBIM-FloorPlan-AI/releases/tag/v1.0.0) provides `M2_DA_FT_v2_best.pt` with SHA-256 `cd7f41460ca1d3cc99bca9c61db8ac83d0381ddec385d55257e3ccb99967ffd7`. Use a separate export environment with `torch`, `torchvision`, `onnx` and `segmentation-models-pytorch`.

```sh
python scripts/export_floorplan_model.py M2_DA_FT_v2_best.pt data/training/structure.onnx
```

In a separate training environment, put PNGs under `data/training/images/{train,val}` and matching TXT files under `labels/{train,val}` in that dataset. Each YOLO polygon line contains the class ID (0 wall, 1 door, 2 window) and normalized vertex pairs in [0, 1]. Keep variants of each floor plan together and reserve separate final test plans.

```sh
python -m pip install -r backend/requirements-floorplan.txt onnx scipy
python -m scripts.train_floorplan_head data/training/structure.onnx data/training data/runs/m2da-01
```

Start each run from the original single-output model with a new output directory. Training freezes the feature extractor and fits 580 parameters in the last layer. It samples missed, false and misclassified opening pixels separately and weights them by region size. Inspect `validation.json` for per-class IoU, precision, recall and individual opening matches.

Candidates must beat both original and mirror-assisted mean IoU while preserving per-class pixel scores. One-to-one matching uses a center tolerance of 1.5% of the longer image side. Lost door or window hits or extra false positives on any validation plan disqualify a candidate. The preferred qualifying variant has the fewest plans with lower mean IoU.

Set `STUDIO_FLOORPLAN_MODEL` to the exported `LayoutLens.onnx` and test independent plans through the workspace. Inference blends aligned original and flipped predictions at 70:30 and checks double-line window symbols. Check annotated paths and final 3D models separately for doorless passages.

[Design workflows](design-workflows.en.md) · [AI settings](ai-connections.en.md) · [Testing in Chinese](testing.md)
