// Replay only a completed job whose original matches the bundled public sample.
import { expect } from "@playwright/test";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { launchReviewBrowser } from "./browser.mjs";

const id = process.argv[2];
if (!/^[0-9a-f]{32}$/.test(id || "")) throw Error("请提供已完成的公开示例任务 ID");
const base = process.env.STUDIO_BASE_URL || "http://127.0.0.1:8000";
const output = path.resolve(process.env.README_RECORDING_DIR || "data/readme-recording");
await mkdir(output, { recursive: true });
const manifest = path.join(output, "white-model.json");
await writeFile(manifest, JSON.stringify({ schema: 2, status: "recording" }));
const browser = await launchReviewBrowser();
try {
  const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
  const job = await (await page.request.get(base + "/api/jobs/" + id)).json();
  expect(job.status).toBe("succeeded");
  const source = await (await page.request.get(base + job.source_url)).body();
  expect(source.equals(await readFile("public/sample-floorplan.png"))).toBe(true);
  const frames = [], errors = [], blockedWrites = [];
  page.on("pageerror", (error) => errors.push(error.message));
  let draft = { document: null, revision: 0 };
  await page.route("**/api/**", (route) => {
    const req = route.request();
    if (decodeURIComponent(new URL(req.url()).pathname) === "/api/drafts/studio:" + id &&
        ["GET", "POST"].includes(req.method())) {
      if (req.method() === "POST")
        draft = { document: req.postDataJSON().document, revision: draft.revision + 1 };
      return route.fulfill({ json: draft });
    }
    if (["GET", "HEAD"].includes(route.request().method())) return route.continue();
    blockedWrites.push(new URL(route.request().url()).pathname);
    return route.abort();
  });
  await page.goto(base + "/?project=" + id + "&roamView=overview#roam");
  const stage = page.locator(".roam-stage");
  const canvas = stage.locator(".roam-canvas canvas");
  const compare = stage.getByRole("button", { name: "原图与整屋白模对照" });
  async function shot(label, duration) {
    const file = path.join(output, "white-model-" + frames.length + ".png");
    await stage.screenshot({ path: file, animations: "disabled", timeout: 60000 });
    frames.push({ file, label, duration });
  }
  await expect(canvas).toBeVisible({ timeout: 120000 });
  await shot("从整屋白模查看空间布局", 1700);
  await compare.click();
  await stage.locator(".comparison-reference img").evaluate((img) => img.decode());
  await shot("打开原图对照，保留当前视角", 1750);
  await stage.getByRole("button", { name: "垂直俯视" }).click();
  await shot("从正上方核对房间与门洞", 2100);
  await stage.getByRole("button", { name: "立体鸟瞰" }).click();
  const box = await canvas.boundingBox();
  const x = box.x + box.width / 2, y = box.y + box.height / 2;
  await page.mouse.move(x, y);
  await page.mouse.down();
  for (let i = 1; i <= 6; i++) {
    await page.mouse.move(x + i * 10, y, { steps: 2 });
    await shot("拖动白模查看不同方向", i === 6 ? 1250 : 110);
  }
  await page.mouse.up();
  await compare.click();
  await expect(stage.locator(".comparison-reference")).toHaveCount(0);
  await shot("收起原图，继续浏览整屋", 1500);
  expect(errors).toEqual([]);
  expect(blockedWrites).toEqual([]);
  await writeFile(manifest, JSON.stringify({ schema: 2, status: "complete", frames, errors, blocked_writes: blockedWrites }));
} finally {
  await browser.close();
}
