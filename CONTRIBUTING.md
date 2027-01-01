<p align="center"><strong>English</strong> | <a href="CONTRIBUTING.zh-CN.md">简体中文</a></p>

# Contributing to LayoutSculpt

See the [README](README.md) for installation, AI setup, and startup instructions. The [documentation index (in Chinese)](docs/README.md) covers individual features. Use pnpm for JavaScript dependencies and prefer the project's `.venv` for Python.

## Shared contracts

Use Node.js 22.18+ for type generation. After installing the backend and frontend dependencies, run `pnpm typecheck`. This exports FastAPI’s OpenAPI schema into an isolated workspace, generates ignored types in `frontend/src/generated`, and checks the TypeScript modules. Use `pnpm types:generate` to refresh editor hints after schema changes.

Register language metadata in `shared/languages.json` and model namespaces in `shared/ai-providers.json`. Supply translations, prompts and catalog labels for each locale. Pair each provider with a backend adapter, connection settings and its own tests. Keep secrets out of shared configuration.

## Before you start

1. Run `git status` to check for local changes. Save your work before pulling updates.
2. Choose a branch prefix that matches the change, such as `feat/`, `fix/`, `docs/`, `test/`, `refactor/`, or `chore/`. Add a short English description, as in `fix/gaussian-history`. Avoid overwriting other people's work or force-pushing to shared branches.
3. Run `pnpm dev:all` to start the development environment. Set `STUDIO_FRONTEND_PORT` in `.env` so all development tools use the same port. Changing the Vite port alone can leave them out of sync.

## What to commit

- Include code, project `skills/`, tests, documentation, dependency lockfiles, and official GLB models, thumbnails, and textures.
- Exclude `.env`, secrets, sign-in records, local `data/`, databases, user uploads, DIY creations, caches, logs, dependency directories, and build output.
- Use only credential-free configuration examples in `.env.example`. Keep external data directories outside the repository.
- `.gitignore` applies only to untracked files. Run `git ls-files -ci --exclude-standard` to find tracked files that match ignore rules.
- Before adding your own GLB files to the assets directory, confirm you can publish them and document their sources. Keep your full local asset database private.
- `.gitattributes` standardizes line endings, sets CRLF for `.cmd` and `.bat` files, and treats models and images as binary files. Editors can use `.editorconfig` to apply the same formatting.

## Interface translations

Keep Chinese and English together in the feature’s JSON file under `frontend/src/i18n/`. Use a stable English key with matching placeholders. Use codes for stages, events and API errors. Register their labels in `shared/job-stages.json`, `shared/job-events.json` and `shared/api-errors.json`. Pass values as structured parameters. Keep display labels out of business decisions.

Maintain one English Skill per task. Pass the original request unchanged and set `output_language` to `zh` or `en`. Use stable IDs for room and furniture choices. Mark automatic furniture names with `auto_name=true` and set it to `false` when a user renames an item, even if the new name matches the current label.

Normalize new AI-generated IDs and their references together at the AI boundary. Use the same validation for responses and cache hits. Edits, imports, rebuilds and retries must validate existing IDs and reject invalid ones. Only the editor sets fields listed by `editor_fields()`.

Report and spreadsheet labels live in `shared/report.json`.

Store live feedback as a translation key and interpolation values, for example `{ localKey: "tours.preparingRoom", values: { room, current, total } }`. Resolve it at render time with `displayApiError`. Run `pnpm test:frontend` to check translation pairs, placeholders, static keys and literal JSX text including accessibility labels. Keep exceptions for names and units narrow.

Filter and save built-in assets by stable English IDs. Keep furniture categories in `shared/furniture-facets.json`, variants and search labels in `shared/furniture-tags.json`, and material families and finishes in `shared/material-facets.json`. When changing a catalog, update its generator and the relevant English names in `shared/furniture.en.json`, `shared/materials.en.json`, `frontend/src/library/*.en.json` or `architectureLabels.js`. Preserve custom names, imported filenames and saved IDs. Search in both languages and verify that the same asset ID is selected.

`backend/tests/test_business_identifiers.py` checks identifiers in API and AI contracts, built-in catalogs and application code. Put display names for new fields in translation tables. The frontend and backend share generation form labels in `shared/generation-fields.json`.

## Before you commit

```sh
pnpm test:backend
pnpm typecheck
pnpm test:frontend
pnpm build
pnpm test:prelaunch
node scripts/prelaunch.mjs --bilingual
git diff --check
git diff --cached --check
git diff --cached --stat
git ls-files -ci --exclude-standard
```

Backend and browser tests use isolated data and mock AI services. To evaluate recognition quality, run a separate test with a real AI service. Identify which results came from mocks and which came from a live account. See the [testing guide (in Chinese)](docs/testing.md) for the full procedure and browser setup on macOS.

When changing user entry points, default workflows, APIs, or environment variables, update the README and the relevant feature guides. Keep the dates and actual results in past test reports. Use fresh results to verify the current version.

In your commit message, describe the request or problem and how you addressed it. Include reproduction steps and test results when helpful. Check for new remote commits before pushing, then verify the commit ID on the remote branch. Check GitHub for the actual CI status.

---

[← Documentation (in Chinese)](docs/README.md) · [Back to the project](README.md)
