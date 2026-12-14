import { expect } from "@playwright/test";
import { launchReviewBrowser } from "./browser.mjs";

const base = process.env.REVIEW_URL || "http://127.0.0.1:8000";
const browser = await launchReviewBrowser();

// 检查实际级联结果。透明控件逐层与祖先底色合成。
function contrast(element) {
  const rgb = (value) => value.match(/[\d.]+/g).map(Number);
  const over = (fg, bg) =>
    fg.slice(0, 3).map((n, i) => n * (fg[3] ?? 1) + bg[i] * (1 - (fg[3] ?? 1)));
  const layers = [];
  for (let node = element; node; node = node.parentElement)
    layers.unshift(rgb(getComputedStyle(node).backgroundColor));
  const bg = layers.reduce((base, layer) => over(layer, base), [255, 255, 255]);
  const fg = over(rgb(getComputedStyle(element).color), bg);
  const luminance = (color) =>
    color.reduce((sum, channel, i) => {
      const x = channel / 255;
      return (
        sum +
        [0.2126, 0.7152, 0.0722][i] *
          (x <= 0.04045 ? x / 12.92 : ((x + 0.055) / 1.055) ** 2.4)
      );
    }, 0);
  const [low, high] = [luminance(fg), luminance(bg)].sort((a, b) => a - b);
  return (high + 0.05) / (low + 0.05);
}

try {
  const page = await browser.newPage({
    viewport: { width: 1440, height: 960 },
  });
  await page.goto(base + "/?project=sample&roamView=overview#roam");
  const angles = page.getByRole("group", { name: "整屋视角" });
  await expect(angles).toBeVisible({ timeout: 60000 });
  async function checkHover(control) {
    await control.hover();
    await control.evaluate(async (node) => {
      await Promise.all(
        node.getAnimations().map((animation) => animation.finished),
      );
    });
    const labels = control
      .locator("span, small, strong, b, em")
      .filter({ visible: true });
    const ratios = [await control.evaluate(contrast)];
    for (const label of await labels.all()) {
      if (
        await label.evaluate((n) =>
          [...n.childNodes].some(
            (child) =>
              child.nodeType === Node.TEXT_NODE && child.textContent.trim(),
          ),
        )
      )
        ratios.push(await label.evaluate(contrast));
    }
    const ratio = Math.min(...ratios);
    expect(
      ratio,
      (await control.innerText()).trim() + " 悬停对比度",
    ).toBeGreaterThanOrEqual(4.5);
    console.log((await control.innerText()).trim(), ratio.toFixed(2));
  }
  for (const name of ["立体鸟瞰", "垂直俯视"])
    await checkHover(angles.getByRole("button", { name }));
  await checkHover(page.getByRole("button", { name: "我的方案", exact: true }));
  await page.goto(base + "/#new-model");
  for (const name of [/自主 3D 模型/, /真实漫游.*白模/])
    await checkHover(
      page.locator(".creation-modes").getByRole("button", { name }),
    );
  for (const [route, selector] of [
    ["diy", ".diy-mode-sidebar nav button"],
    ["ai", ".ai-provider-card"],
    ["library", ".library-card"],
  ]) {
    await page.goto(base + "/#" + route);
    await checkHover(page.locator(selector + ":visible:enabled").first());
  }

  // 展开筛选后，来源按钮仍需完整可见，名称和数量都要能读清。
  const sources = page.locator(".library-source-tabs");
  await page.locator(".library-extra-filters summary").click();
  await expect(sources).toBeVisible();
  expect(await sources.evaluate((el) => el.scrollWidth <= el.clientWidth)).toBe(true);
  await checkHover(sources.getByRole("button", { name: /全部模型/ }));
  await checkHover(sources.getByRole("button", { name: /官方家具/ }));

  // 模拟没有局部悬停规则的新组件，防止全站规则再次覆盖继承的前景色。
  await page.locator(".studio-shell").evaluate((shell) => {
    const surface = document.createElement("div");
    surface.style.cssText =
      "position:fixed;top:0;left:0;z-index:10000;background:#203a30;color:white";
    const button = document.createElement("button");
    button.textContent = "深色底回归样例";
    surface.append(button);
    shell.append(surface);
  });
  await checkHover(page.getByRole("button", { name: "深色底回归样例" }));
} finally {
  await browser.close();
}
