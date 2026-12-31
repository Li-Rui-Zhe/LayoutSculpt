import { readFile } from "node:fs/promises";
import { expect } from "@playwright/test";
import showcase from "../../frontend/src/showcase.json" with { type: "json" };
import { launchReviewBrowser } from "./browser.mjs";

const base = process.env.REVIEW_URL || "http://127.0.0.1:8000";
const browser = await launchReviewBrowser();
try {
  const page = await browser.newPage({ locale: "zh-CN" });
  const errors = [];
  page.on("pageerror", (error) => errors.push(error.message));
  await page.goto(base + "/#new-model");
  const modes = page.getByRole("group", { name: "创建模式" });
  const model = modes.getByRole("button", { name: /自主 3D 模型/ });
  const roam = modes.getByRole("button", { name: /真实漫游/ });
  const caption = page.locator(".file-caption");
  await expect(model).toBeEnabled();
  await page
    .getByLabel("选择户型图", { exact: true })
    .setInputFiles("public/sample-floorplan.png");
  await roam.click();
  await expect(caption).toContainText("sample-floorplan.png");
  await page.getByRole("button", { name: /使用示例户型/ }).click();
  await expect(caption).toContainText("示例户型.png");
  await model.click();
  await expect(caption).toContainText("sample-floorplan.png");
  await roam.click();
  await expect(caption).toContainText("示例户型.png");
  await page.reload();
  await expect(caption).toContainText("示例户型.png");
  await page.getByRole("button", { name: "清空重填" }).click();
  await page.locator("summary").filter({ hasText: "漫游名称与备注" }).click();
  await page.getByLabel("漫游名称").fill("待补图的草稿");
  await model.click();
  await expect(caption).toContainText("sample-floorplan.png");
  await roam.click();
  await expect(roam).toBeEnabled();
  await expect(page.locator(".upload-drop img")).toHaveCount(0);
  await page.locator("summary").filter({ hasText: "漫游名称与备注" }).click();
  await expect(page.getByLabel("漫游名称")).toHaveValue("待补图的草稿");
  console.log("切换时沿用图片，保留各自草稿，刷新后可恢复。");

  const makeRecord = (id, roomName, projectId) => ({
    id,
    prompt: "自然采光",
    status: "ready",
    created_at: "2026-01-01T00:00:00Z",
    context: { framing: "panorama", projectId, roomName },
    thumbnail_url: "/sample-floorplan.png",
    view_url: "/sample-floorplan.png",
    image_url: "/sample-floorplan.png",
  });
  const other = makeRecord("a".repeat(32), "其他户型房间", "b".repeat(32));
  const current = makeRecord("c".repeat(32), "历史测试房间", "sample");
  let items = [other];
  let queuePause = null;
  await page.route("**/api/interior-images", (route) =>
    route.fulfill({ json: { items, queue_pause: queuePause } }),
  );
  await page.goto(base + "/?project=sample#roam");
  const history = page.getByRole("button", { name: "漫游历史", exact: true });
  const dialog = page.getByRole("dialog", { name: "漫游历史" });
  await history.click();
  await expect(dialog.getByText("这个户型还没有全景记录。")).toBeVisible();
  await expect(dialog.getByText("其他户型房间")).toHaveCount(0);

  items = [other, { ...current, batch_id: "batch-1" }];
  await page.reload();
  await history.click();
  await dialog.locator("summary").filter({ hasText: "批量生成全景" }).click();
  await expect(dialog.getByText("其他户型房间")).toHaveCount(0);
  await dialog.getByRole("button", { name: /历史测试房间/ }).click();
  await expect(dialog).toHaveCount(0);
  await expect(page.getByRole("button", { name: "返回最新" })).toBeVisible();
  expect(new URL(page.url()).searchParams.get("roamVersion")).toBe(current.id);
  await page.getByRole("button", { name: "返回最新" }).click();
  const rooms = page
    .getByRole("group", { name: "切换房间" })
    .getByRole("button");
  await expect(rooms.nth(1)).toBeVisible();
  const names = await rooms.evaluateAll((buttons) =>
    buttons
      .slice(0, 2)
      .map((button) => button.getAttribute("aria-label").split(" · ")[0]),
  );
  const bytes = await readFile(
    new URL(`../../public${showcase.model_url}`, import.meta.url),
  );
  const gltf = JSON.parse(bytes.toString("utf8", 20, 20 + bytes.readUInt32LE(12)));
  const floors = gltf.nodes
    .map((node) => node.extras)
    .filter((data) => data?.structure_kind === "room");
  items = names.map((name, index) => {
    const floor = floors.find((item) => item.room_name === name);
    const record = makeRecord(String(index + 1).repeat(32), name, "sample");
    record.context.roomId = floor.room_id;
    record.context.roomKind = floor.intended_use || floor.room_type;
    record.context.rotation = 0;
    return record;
  });
  await page.reload();
  await rooms.nth(0).click();
  const white = page.getByRole("button", { name: "室内白模", exact: true });
  const rendered = page.getByRole("button", { name: "写实全景", exact: true });
  await expect(rendered).toBeEnabled();
  await white.click();
  await rooms.nth(1).click();
  await expect(white).toHaveAttribute("aria-pressed", "true");
  await rendered.click();
  await rooms.nth(0).click();
  await expect(rendered).toHaveAttribute("aria-pressed", "true");
  const style = page.getByLabel("全屋风格", { exact: true });
  const prior = page.getByText("当前显示上一版全景，生成后可查看新风格。");
  await expect(style).toHaveValue("custom");
  await style.selectOption({ label: "现代胡桃木" });
  await expect(prior).toBeVisible();
  await style.selectOption("custom");
  await expect(page.getByLabel("装修想法", { exact: true })).toHaveValue(
    "自然采光",
  );
  await expect(prior).toBeHidden();
  const exterior = page.getByLabel("窗外景色", { exact: true });
  await exterior.selectOption("trees");
  await expect(prior).toBeVisible();
  await exterior.selectOption("auto");
  await expect(prior).toBeHidden();
  const effect = {
    ...makeRecord("e".repeat(32), "效果图取景", "sample"),
    context: { framing: "room", projectId: "sample", roomName: "效果图取景" },
  };
  // 空闲时已停止轮询。在其他标签页发起生图后，回到漫游应能立即看到占用和停止入口。
  const focusRoam = () => page.evaluate(() => window.dispatchEvent(new Event("focus")));
  const stop = page.getByRole("button", { name: "停止生成", exact: true });
  items = [{ ...current, status: "generating", image_url: null }];
  await focusRoam();
  await expect(stop).toBeVisible();
  items = [{ ...other, status: "generating", image_url: null }];
  await focusRoam();
  await expect(page.getByRole("button", { name: "其他方案正在生成全景" })).toBeDisabled();
  await expect(stop).toHaveCount(0);
  await expect(page.getByRole("button", { name: /生成整屋全景/ })).toBeEnabled();
  items = [{ ...other, status: "queued", image_url: null }];
  queuePause = "请检查本机登录状态。";
  await focusRoam();
  await expect(page.getByRole("button", { name: "恢复所有方案的全景队列" })).toBeVisible();
  await expect(page.getByRole("button", { name: /停止排队/ })).toHaveCount(0);
  queuePause = null;
  items = [{ ...effect, status: "generating", image_url: null }];
  await page.evaluate(() => window.dispatchEvent(new Event("online")));
  await expect(page.getByRole("button", { name: "效果图生成中，请稍候" })).toBeDisabled();
  await expect(stop).toHaveCount(0);
  items = [effect];
  await focusRoam();
  await expect(page.getByRole("button", { name: "生成本房间" })).toBeEnabled();
  items = [{ ...current, status: "queued" }, effect];
  await page.route("**/api/interior-images/capability", (route) =>
    route.fulfill({ json: { available: true } }),
  );
  let submissions = 0;
  await page.route("**/api/interior-image", (route) => {
    submissions++;
    return route.fulfill({ status: 409, json: { detail: "已有任务" } });
  });
  await page.getByRole("button", { name: "打开效果图", exact: true }).click();
  await page.getByRole("button", { name: /我的效果图/ }).click();
  await expect(
    page.getByRole("list", { name: "效果图生成记录" }).getByRole("listitem"),
  ).toHaveCount(1);
  await page.getByRole("button", { name: "复用取景" }).click();
  const blocked = page.getByRole("button", { name: "全景生成中，请稍候" });
  await expect(blocked).toBeDisabled();
  items = [{ ...current, status: "generating" }, effect];
  await page.waitForResponse(
    (response) => new URL(response.url()).pathname === "/api/interior-images",
  );
  await expect(blocked).toBeDisabled();
  await expect(page.getByRole("button", { name: "取消生成" })).toHaveCount(0);
  items = [current, effect];
  await expect(
    page.getByRole("button", { name: "生成效果图", exact: true }),
  ).toBeEnabled();
  expect(submissions).toBe(0);
  expect(errors).toEqual([]);
  console.log(
    "漫游历史、白模和写实切房间、全景队列占用及效果图按钮自动恢复均通过。",
  );
} finally {
  await browser.close();
}
