<p align="center"><a href="CONTRIBUTING.md">English</a> | <strong>简体中文</strong></p>

# 开发与提交说明

安装、AI 接入和启动方式见 [中文 README](README.zh-CN.md)，功能说明见 [文档索引](docs/README.md)。本项目使用 pnpm，Python 优先使用项目内 `.venv`。

## 共享接口与配置

类型生成需要 Node.js 22.18+。安装前后端依赖后运行 `pnpm typecheck`，脚本会在隔离目录中导出 FastAPI 的 OpenAPI 定义，生成 `frontend/src/generated` 下的类型并检查 TypeScript 模块。生成文件由 Git 忽略。修改接口后可单独运行 `pnpm types:generate` 更新编辑器提示。

在 `shared/languages.json` 登记语言，在 `shared/ai-providers.json` 登记模型命名空间。新增语言需补齐翻译、提示词和素材标签。新增供应商需实现后端适配器、接入设置和测试。共享配置中禁止写入密钥。

## 开发前

1. 用 `git status` 检查本地修改，保存自己的工作后再同步远程。
2. 按改动目的选择 `feat/`、`fix/`、`docs/`、`test/`、`refactor/` 或 `chore/` 前缀，后接简短的英文描述，例如 `fix/gaussian-history`。不要覆盖其他人的修改或强制推送共享分支。
3. 使用 `pnpm dev:all` 启动开发环境。开发端口通过 `.env` 的 `STUDIO_FRONTEND_PORT` 统一配置，不要只改 Vite 端口。

## 文件与数据边界

- 提交代码、项目 `skills/`、测试、说明、依赖锁文件和官方 GLB、缩略图、贴图。
- 不提交 `.env`、密钥、登录记录、本机 `data/`、数据库、用户上传图、DIY 成果、缓存、日志、依赖目录和构建输出。
- `.env.example` 只能保存无密钥的配置示例。项目外的数据目录也不要复制进仓库。
- `.gitignore` 只影响尚未被跟踪的文件；用 `git ls-files -ci --exclude-standard` 检查是否有已跟踪的忽略文件。
- 共享自己制作的素材时，仅将确认可公开的 GLB 放入资源目录，并记录来源；不要上传整个本机素材数据库。
- `.gitattributes` 统一文本换行，`.cmd` / `.bat` 使用 CRLF；模型和图片保持二进制。`.editorconfig` 供编辑器采用相同格式。

## 界面翻译

在 `frontend/src/i18n/` 对应功能的 JSON 文件里成对维护中英文。使用稳定的英文键名，保持占位符一致。任务阶段、进度事件和接口错误使用稳定编号，分别在 `shared/job-stages.json`、`shared/job-events.json` 和 `shared/api-errors.json` 注册双语文案。动态值通过结构化参数传递，业务判断只用标识符。

每项任务维护一份英文 Skill，原样传递用户要求，通过 `output_language` 指定 `zh` 或 `en`。房间和家具使用稳定 ID。家具自动命名时设置 `auto_name=true`，用户改名时设为 `false`，即使新名称恰好与默认名称相同。

在接收 AI 结果时统一处理新生成的编号及其引用，模型回包和缓存命中共用校验规则。编辑、导入、重建和重试时校验已有编号，拒绝无效值。`editor_fields()` 中的字段由编辑器管理。

报告和清单文案在 `shared/report.json` 中维护。

动态提示保存翻译键和参数，例如 `{ localKey: "tours.preparingRoom", values: { room, current, total } }`，在渲染时通过 `displayApiError` 取当前语言。运行 `pnpm test:frontend` 检查双语词条、占位符、静态引用和 JSX 硬编码文字（含无障碍标签）。仅对必要的专名、单位设置例外。

内置素材按稳定的英文标识筛选和保存。家具分类、款式与搜索标签分别维护在 `shared/furniture-facets.json` 和 `shared/furniture-tags.json`，材质分类和光泽度维护在 `shared/material-facets.json`。修改目录时同步更新生成脚本及对应的英文名称文件（`shared/furniture.en.json`、`shared/materials.en.json`、`frontend/src/library/*.en.json` 或 `architectureLabels.js`）。保留用户命名、导入文件名和已保存的标识。用中英文搜索同一素材，核对选中的 ID。

后端测试 `backend/tests/test_business_identifiers.py` 检查接口和 AI 契约、内置目录及代码中的业务标识。新增字段时，将显示名放进翻译表。生成表单字段的双语名称由前后端共用 `shared/generation-fields.json`。

## 提交前验证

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

后端与浏览器测试使用隔离数据和模拟 AI。真实 AI 识别质量需要单独评估，不能将模拟测试写成真实账户验证。完整方法和 Mac 浏览器准备方式见 [测试说明](docs/testing.md)。

改变用户入口、默认流程、接口或环境变量时，同时更新 README 和对应功能文档。历史验收记录保留日期和实际结果，不把旧测试数量当成当前版本的通过证据。

请在提交日志中写清需求或问题以及实现思路，必要时附上复现步骤和验证结果。推送前检查远端是否有新提交，推送后核对远程分支提交号。CI 结果以 GitHub 实际运行状态为准。

---

[← 文档中心](docs/README.md) · [返回项目首页](README.zh-CN.md)
