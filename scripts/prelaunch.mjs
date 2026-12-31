import { existsSync } from "node:fs";
import { mkdir, realpath, rm, writeFile } from "node:fs/promises";
import { once } from "node:events";
import { createServer } from "node:net";
import { randomUUID } from "node:crypto";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { spawn, execFileSync } from "node:child_process";
import { findPython } from "./python.mjs";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
if (!existsSync(path.join(root, "dist", "index.html")))
  throw new Error("请先执行 pnpm build。");
// Use a free test port without stopping or reusing any existing service.
const socket = createServer();
await new Promise((resolve, reject) => {
  socket.once("error", reject);
  socket.listen(0, "127.0.0.1", resolve);
});
const port = socket.address().port;
await new Promise((resolve) => socket.close(resolve));
const base = `http://127.0.0.1:${port}`;
const testRoot = path.join(await realpath(root), "data", "prelaunch-tests");
const testData = path.join(testRoot, randomUUID());
async function checkTestRoot() {
  if ((await realpath(testRoot)) !== testRoot)
    throw new Error("验收目录含有重定向，请检查 data/prelaunch-tests 路径。");
}
const recognitionCheckpoint = process.argv.includes("--recognition-checkpoint");
const sourceEvidence = process.argv.includes("--source-evidence");
const python = findPython(root);
await mkdir(testRoot, { recursive: true });
await checkTestRoot();
await mkdir(testData);
const child = spawn(
  python,
  [
    "-m",
    "uvicorn",
    sourceEvidence
      ? "backend.tests.source_evidence_app:app"
      : recognitionCheckpoint
        ? "backend.tests.recognition_checkpoint_app:app"
        : "backend.tests.prelaunch_app:app",
    "--host",
    "127.0.0.1",
    "--port",
    String(port),
  ],
  {
    cwd: root,
    windowsHide: true,
    stdio: ["ignore", "ignore", "pipe"],
    env: {
      ...process.env,
      PYTHONUTF8: "1",
      // Disposable browser fixtures must not download a model or install Python packages.
      STUDIO_FLOORPLAN_AUTO_INSTALL: "0",
      STUDIO_FLOORPLAN_MODEL: "",
      STUDIO_FLOORPLAN_PYTHON: "",
      STUDIO_TEST_PORT: String(port),
      STUDIO_TEST_DATA: testData,
    },
  },
);
const closed = new Promise((resolve) => child.once("close", resolve));
let serverLog = "";
let passed = false;
child.stderr.on("data", (data) => {
  serverLog = (serverLog + data).slice(-8000);
});
try {
  await once(child, "spawn");
  let ready = false;
  for (let attempt = 0; attempt < 100; attempt++) {
    if (child.exitCode !== null)
      throw new Error(`验收服务启动失败：${serverLog}`);
    try {
      const response = await fetch(`${base}/api/health`, {
        signal: AbortSignal.timeout(500),
      });
      ready = response.ok;
    } catch {}
    if (ready) break;
    await new Promise((resolve) => setTimeout(resolve, 200));
  }
  if (!ready) throw new Error(`验收服务启动超时：${serverLog}`);
  process.env.REVIEW_URL = base;
  if (process.argv.includes("--bilingual")) {
    const gate = path.join(testData, "wait-for-preview");
    await writeFile(gate, "");
    try {
      const { reviewLanguages } = await import("./review/verify_languages.mjs");
      await reviewLanguages(() => rm(gate, { force: true }));
    } finally {
      await rm(gate, { force: true });
    }
  } else if (process.argv.includes("--placement")) {
    process.env.STUDIO_BASE_URL = base;
    await import("./review/verify_architecture_library.mjs");
  } else if (process.argv.includes("--panorama")) {
    await import("./review/verify_panorama_templates.mjs");
  } else if (process.argv.includes("--roam")) {
    await import("./review/verify_creation_and_roam_history.mjs");
  } else if (process.argv.includes("--hover")) {
    await import("./review/verify_hover_contrast.mjs");
  } else if (process.argv.includes("--diy")) {
    await import("./review/verify_diy_studio.mjs");
  } else if (process.argv.includes("--gaussian")) {
    await import("./review/verify_gaussian_studio.mjs");
  } else if (sourceEvidence) {
    await import("./review/verify_source_evidence.mjs");
  } else if (recognitionCheckpoint) {
    await import("./review/verify_recognition_checkpoint.mjs");
  } else {
    if (!process.argv.includes("--progressive")) {
      await import("./review/verify_hover_contrast.mjs");
      await import("./review/prelaunch_review.mjs");
      await import("./review/resilience_review.mjs");
    }
    const gate = path.join(testData, "wait-for-preview");
    await writeFile(gate, "");
    try {
      const { reviewProgressive } =
        await import("./review/progressive_review.mjs");
      await reviewProgressive(() => rm(gate, { force: true }));
    } finally {
      await rm(gate, { force: true });
    }
  }
  passed = true;
} finally {
  if (process.platform === "win32") {
    try {
      execFileSync("taskkill", ["/PID", String(child.pid), "/T", "/F"], {
        windowsHide: true,
        stdio: "ignore",
      });
    } catch {}
  } else {
    child.kill("SIGTERM");
  }
  await closed;
  if (passed && !process.argv.includes("--keep-data")) {
    await checkTestRoot();
    await rm(testData, { recursive: true, force: true, maxRetries: 3 });
  } else {
    console.log("已保留本次验收数据", testData);
  }
}
