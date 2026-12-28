<p align="center"><strong>English</strong> | <a href="CONTRIBUTING.zh-CN.md">简体中文</a></p>

# Contributing to LayoutSculpt

See the [README](README.md) for installation, AI setup, and startup instructions. The [documentation index (in Chinese)](docs/README.md) covers individual features. Use pnpm for JavaScript dependencies and prefer the project's `.venv` for Python.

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

## Before you commit

```sh
pnpm test:backend
pnpm test:frontend
pnpm build
pnpm test:prelaunch
git diff --check
git diff --cached --check
git diff --cached --stat
git ls-files -ci --exclude-standard
```

Backend and browser tests use isolated data and mock AI services. To evaluate recognition quality, run a separate test with a real AI service. Identify which results came from mocks and which came from a live account. See the [testing guide (in Chinese)](docs/testing.md) for the full procedure and browser setup on macOS.

When changing user entry points, default workflows, APIs, or environment variables, update the README and the relevant feature guides. Keep the dates and actual results in past test reports. Use fresh results to verify the current version.

Write commit messages in Chinese. Describe the request or problem and how you addressed it. Include reproduction steps and test results when helpful. Check for new remote commits before pushing, then verify the commit ID on the remote branch. Check GitHub for the actual CI status.

---

[← Documentation (in Chinese)](docs/README.md) · [Back to the project](README.md)
