// 通过实际画布取景，拦截提交以免向用户的队列写入或调用生图服务。
import { expect } from "@playwright/test";
import { launchReviewBrowser } from "./browser.mjs";

const base = process.env.REVIEW_URL || "http://127.0.0.1:8000";
const browser = await launchReviewBrowser();
try {
  const page = await browser.newPage({
    locale: "zh-CN",
    viewport: { width: 1450, height: 980 },
  });
  // 记录实际室内白模导出，验证单房间提交直接复用用户看到的底图。
  await page.addInitScript(() => {
    const exportCanvas = HTMLCanvasElement.prototype.toDataURL;
    window.whitePreviews = [];
    HTMLCanvasElement.prototype.toDataURL = function (...args) {
      const result = exportCanvas.apply(this, args);
      if (
        this.width === 2048 &&
        this.height === 1024 &&
        args[0] === "image/jpeg"
      )
        window.whitePreviews.push(result);
      return result;
    };
  });
  const requests = [];
  const errors = [];
  page.on("pageerror", (error) => errors.push(error.message));
  let items = [];
  let queuePause = null;
  await page.route("**/api/interior-images", (route) =>
    route.fulfill({ json: { items, queue_pause: queuePause } }),
  );
  async function intercept(route) {
    const req = route.request();
    const form = await new Response(req.postDataBuffer(), {
      headers: { "content-type": req.headers()["content-type"] },
    }).formData();
    const contexts = form.getAll("context").map(JSON.parse);
    const views = form.getAll("view");
    const guides = form.getAll("guide");
    requests.push({ contexts, views, guides, prompt: form.get("prompt") });
    const generated = contexts.map((context, index) => ({
      id: (requests.length * 1000 + index).toString(16).padStart(32, "0"),
      status: "ready",
      prompt: form.get("prompt"),
      context,
      created_at: new Date().toISOString(),
      view_url: "/sample-floorplan.png",
      image_url: "/sample-floorplan.png",
    }));
    items = [...generated, ...items];
    await route.fulfill({
      status: 202,
      json: req.url().endsWith("/batch") ? { items: generated } : generated[0],
    });
  }
  await page.route("**/api/interior-image", intercept);
  await page.route("**/api/interior-images/batch", intercept);
  await page.goto(base + "/?project=sample#roam");
  const style = page.getByLabel("全屋风格");
  await expect(style).toHaveValue("woodCream");
  const brief = page.getByLabel("装修想法");
  await page.getByRole("button", { name: "装修与窗景", exact: true }).click();
  const defaultPrompt = await brief.inputValue();
  await style.selectOption("custom");
  await brief.fill(defaultPrompt);
  await expect(style).toHaveValue("custom");
  await brief.fill("浅橡木配亚麻");
  await style.selectOption({ label: "现代胡桃木" });
  await style.selectOption("custom");
  await expect(brief).toHaveValue("浅橡木配亚麻");
  await style.selectOption({ label: "原木奶油" });
  await page.getByRole("button", { name: "收起设置", exact: true }).click();
  await page.getByRole("button", { name: "整屋俯视", exact: true }).click();
  await expect(page.getByLabel("整屋白模，可拖动旋转和缩放")).toBeVisible();
  await page.getByRole("button", { name: "室内白模", exact: true }).click();
  await expect(
    page.getByRole("region", { name: "白模全景", exact: true }),
  ).toBeVisible();
  const previews = await page.evaluate(() => ({
    count: window.whitePreviews.length,
    last: window.whitePreviews.at(-1),
  }));
  expect(previews.count).toBeGreaterThan(0);
  await page.getByRole("button", { name: "生成本房间", exact: true }).click();
  await expect.poll(() => requests.length, { timeout: 30000 }).toBe(1);
  expect(requests[0].contexts).toHaveLength(1);
  expect(requests[0].contexts[0].roomKind).toBe("living");
  expect(requests[0].contexts[0].landmarks.length).toBeGreaterThan(0);
  expect(
    Buffer.from(await requests[0].views[0].arrayBuffer()).toString("base64"),
  ).toBe(previews.last.split(",")[1]);
  expect(await page.evaluate(() => window.whitePreviews.length)).toBe(
    previews.count,
  );
  await style.selectOption({ label: "现代胡桃木" });
  await page.getByRole("button", { name: /按当前风格生成整屋/ }).click();
  await expect
    .poll(() => requests.length, { timeout: 120000 })
    .toBeGreaterThan(1);
  await expect(
    page.getByRole("button", { name: /按当前风格生成整屋|生成剩余房间/ }),
  ).toHaveCount(0, { timeout: 120000 });
  expect(requests[1].contexts.length).toBeGreaterThan(1);
  expect(requests[1].prompt).toContain("dark walnut furniture");
  expect(requests[1].contexts.every((c) => c.stylePreset === "modernWalnut")).toBe(true);
  expect(
    requests[1].contexts.some(
      (c) => c.roomId === requests[0].contexts[0].roomId,
    ),
  ).toBe(true);
  for (const request of requests) {
    expect(request.views).toHaveLength(request.contexts.length);
    expect(request.guides).toHaveLength(request.contexts.length);
    // 客厅有可见的沙发，单间和全屋都应保留同一个开场角度。
    for (const context of request.contexts) {
      // The bundled sample uses only built-in furniture, even in the Chinese UI.
      for (const { label } of context.landmarks) {
        expect(label).toMatch(/^[a-z]/i);
        expect(label).not.toMatch(/\p{Script=Han}/u);
      }
      if (context.roomId === requests[0].contexts[0].roomId) {
        expect(context.pitch).toBeGreaterThanOrEqual(-42);
        expect(context.pitch).toBeLessThanOrEqual(42);
        expect(context.pitch).toBe(requests[0].contexts[0].pitch);
      }
    }
    for (const [i, guide] of request.guides.entries()) {
      const png = Buffer.from(await guide.arrayBuffer());
      expect(guide.type).toBe("image/png");
      expect([png.readUInt32BE(16), png.readUInt32BE(20)]).toEqual([
        2048, 1024,
      ]);
      expect(guide.size).toBeGreaterThan(2000);
      expect(request.views[i].type).toBe("image/jpeg");
    }
  }
  await page.getByRole("button", { name: "整屋俯视", exact: true }).click();
  const overview = page.getByLabel("整屋白模，可拖动旋转和缩放");
  await expect(overview).toBeVisible();
  const box = await overview.boundingBox();
  const x = box.x + box.width / 2;
  const y = box.y + box.height / 2;
  await page.mouse.move(x, y);
  await page.mouse.down();
  await page.mouse.move(x + 32, y, { steps: 4 });
  await page.mouse.up();
  await expect(overview).toBeVisible();
  await page.getByRole("button", { name: "立体鸟瞰" }).click();
  await page.mouse.move(x, y);
  const hint = page.locator(".roam-room-hint");
  await expect(hint).toBeVisible();
  const roomName = (await hint.innerText()).split(" · ").at(-1);
  await page.mouse.click(x, y);
  await expect(overview).toHaveCount(0);
  await page.setViewportSize({ width: 390, height: 844 });
  const switcher = page.getByLabel("切换当前房间");
  await expect(switcher).toBeVisible();
  await expect(switcher.locator("option:checked")).toHaveText(roomName);
  await switcher.selectOption({ label: "主卧" });
  await expect(page.locator(".roam-viewbar strong")).toHaveText("主卧");
  const total = requests.length;
  const ready = items;
  items = [{ ...ready[0], status: "queued", image_url: null, batch_id: "paused" }, ...ready.slice(1)];
  queuePause = "请检查本机登录状态。";
  await page.route("**/api/interior-images/queue/resume", (route) => {
    queuePause = null;
    items = ready;
    return route.fulfill({ json: { ok: true } });
  });
  await page.reload();
  await expect(page.getByText(queuePause)).toBeVisible();
  await expect(page.getByRole("button", { name: "停止排队" })).toBeVisible();
  const resume = page.getByRole("button", { name: "继续生成排队的全景" });
  await resume.click();
  await expect(resume).toHaveCount(0);
  expect(queuePause).toBeNull();
  const stop = page.getByRole("button", { name: "停止生成", exact: true });
  let stops = 0;
  await page.route("**/api/interior-images/projects/sample/cancel", (route) => {
    expect(route.request().method()).toBe("POST");
    stops++;
    items = ready;
    return route.fulfill({ json: { ok: true } });
  });
  for (const batch of [false, true]) {
    items = [
      { ...ready[0], status: "generating", image_url: null },
      ...ready.slice(1),
    ];
    if (batch) {
      items[0].batch_id = "test";
      items[1] = { ...items[1], status: "queued", image_url: null, batch_id: "test" };
    }
    await page.reload();
    await expect(stop).toBeVisible();
    await expect(page.getByRole("button", { name: "仅停止排队" })).toHaveCount(batch ? 1 : 0);
    await stop.click();
    await expect(stop).toHaveCount(0);
  }
  expect(stops).toBe(2);
  expect(requests).toHaveLength(total);
  expect(errors).toEqual([]);
  console.log("白模单房间、整屋双图、换风格、去重、手机端暂停恢复和停止生成已通过。");
} finally {
  await browser.close();
}
