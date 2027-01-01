import { expect } from "@playwright/test";
import { launchReviewBrowser } from "./browser.mjs";

export async function reviewLanguages(releasePlanning) {
  const base = process.env.REVIEW_URL;
  const browser = await launchReviewBrowser();
  try {
    const context = await browser.newContext({
      locale: "en-US",
      viewport: { width: 1440, height: 960 },
    });
    const page = await context.newPage();
    const errors = [];
    const writes = [];
    const models = [];
    page.on("pageerror", (error) => errors.push(error.message));
    page.on("request", (request) => {
      const path = new URL(request.url()).pathname;
      if (request.method() === "POST") writes.push(path);
      if (path.endsWith(".glb")) models.push(path);
    });
    const button = (name) => page.getByRole("button", { name, exact: true });
    async function checkControls(selector, widths) {
      const original = page.viewportSize();
      const controls = page.locator(selector);
      for (const width of widths) {
        await page.setViewportSize({ width, height: original.height });
        await expect(controls.first()).toBeVisible();
        const clipped = await controls.evaluateAll((nodes) =>
          nodes
            .filter((node) => node.scrollWidth > node.clientWidth + 1)
            .map((node) => node.innerText),
        );
        expect(clipped, selector + " at " + width).toEqual([]);
      }
      await page.setViewportSize(original);
    }
    const toEnglish = () => button("Switch to English").click();
    const toChinese = () => button("切换到简体中文").click();
    await page.goto(base + "/#new-model");
    await expect(page.locator("html")).toHaveAttribute("lang", "zh-CN");
    await toEnglish();
    await page.reload();
    await expect(page.locator("html")).toHaveAttribute("lang", "en");
    await expect(
      page.getByRole("heading", { name: "New project" }),
    ).toBeVisible();
    for (const width of [320, 360, 600, 768, 820, 1024, 1440]) {
      await page.setViewportSize({ width, height: 960 });
      await expect(button("切换到简体中文")).toBeVisible();
      await expect(button("Generate 3D model")).toBeVisible();
      expect(
        await page.evaluate(() => document.documentElement.scrollWidth),
      ).toBeLessThanOrEqual(width);
      const clipped = await page
        .locator(
          ".style-choice, .style-choice b, .connection, .generation-footer, .navigation-strip button",
        )
        .evaluateAll((nodes) =>
          nodes
            .filter((node) => node.scrollWidth > node.clientWidth + 1)
            .map((node) => node.innerText),
        );
      expect(clipped, "Clipped controls at " + width).toEqual([]);
      if (width > 700) {
        const inset = await page
          .locator(".navigation-strip .new-project")
          .evaluate((button) => {
            const text = button.querySelector("span").getBoundingClientRect();
            return text.left - button.getBoundingClientRect().left;
          });
        expect(inset).toBeGreaterThanOrEqual(8);
      }
      await page.screenshot({
        path: "data/visual-review/bilingual/new-" + width + ".png",
      });
    }
    const form = page.locator(".new-task-page > form");
    const footer = form.locator(".generation-footer");
    for (const width of [285, 300, 320, 500, 560, 600, 700, 702, 800, 1100]) {
      await form.evaluate((node, w) => {
        node.style.width = w + "px";
      }, width);
      const initialHeight = (await footer.boundingBox()).height;
      const reviewLines = () =>
        footer.locator(".review-modes label span").evaluateAll((labels) =>
          labels.map((label) => {
            const range = document.createRange();
            range.selectNodeContents(label.lastChild);
            return range.getClientRects().length;
          }),
        );
      expect(await reviewLines(), "Automatic at " + width).toEqual([1, 1]);
      await page.getByRole("radio", { name: "Review plan first" }).check();
      expect(await reviewLines(), "Manual at " + width).toEqual([1, 1]);
      expect(
        (await footer.boundingBox()).height,
        "Review mode at " + width,
      ).toBe(initialHeight);
      expect(
        await footer.evaluate((node) => node.scrollWidth <= node.clientWidth),
        "Footer at " + width,
      ).toBe(true);
      await page.getByRole("radio", { name: "Automatic", exact: true }).check();
    }
    await form.evaluate((node) => node.style.removeProperty("width"));
    await page.locator('input[accept^="image/png"]').setInputFiles({
      name: "invalid.txt",
      mimeType: "text/plain",
      buffer: Buffer.from("test"),
    });
    await expect(page.getByRole("alert")).toContainText(
      "Choose a PNG, JPG or WebP floor plan.",
    );
    await toChinese();
    await expect(page.getByRole("alert")).toContainText(
      "请选择 PNG、JPG 或 WebP 户型图。",
    );
    await toEnglish();
    await button("Use sample plan").click();
    await expect(page.locator(".upload-drop img")).toBeVisible();
    await page.locator("#task-name").fill("客厅 · Living Room");
    await page.locator("#project-notes").fill("Keep the hallway clear.");
    await toChinese();
    await expect(page.locator("#task-name")).toHaveValue("客厅 · Living Room");
    await expect(page.locator("#project-notes")).toHaveValue(
      "Keep the hallway clear.",
    );
    await expect(page.locator(".upload-drop img")).toBeVisible();
    await expect(button("生成 3D 模型")).toBeEnabled({ timeout: 30000 });
    expect(writes).toEqual([]);
    await toEnglish();
    const submitted = page.waitForResponse(
      (response) =>
        response.url() === base + "/api/jobs" &&
        response.request().method() === "POST",
    );
    await button("Generate 3D model").click();
    const created = await (await submitted).json();
    expect(created.options.review_mode).toBe("preview");
    expect(created.options.notes).toBe("Keep the hallway clear.");
    expect(created.name).toBe("客厅 · Living Room");
    expect(created.options).not.toHaveProperty("locale");
    const path = "/api/jobs/" + created.id;
    const canvas = page.locator("#viewport canvas");
    await expect(canvas).toHaveAttribute(
      "data-model-url",
      /preview\/model.glb/,
      { timeout: 120000 },
    );
    await expect(
      page.getByText("View progress", { exact: true }),
    ).toBeVisible();
    const initial = await canvas.elementHandle();
    const loaded = models.length;
    const beforeSwitch = writes.length;
    await toChinese();
    await expect(page.getByText("查看进展", { exact: true })).toBeVisible();
    await toEnglish();
    expect(
      await initial.evaluate(
        (el) => el === document.querySelector("#viewport canvas"),
      ),
    ).toBe(true);
    expect(models).toHaveLength(loaded);
    expect(writes).toHaveLength(beforeSwitch);
    await releasePlanning();
    await expect(canvas).toHaveAttribute(
      "data-model-url",
      /artifacts\/model.glb/,
      { timeout: 120000 },
    );
    const job = await (await page.request.get(base + path)).json();
    expect(job.stage_code).toBe("complete");
    expect(job.result.consistency.source_reviewed).toBe(false);
    for (const width of [320, 360, 390, 540, 701, 820, 1024, 1440]) {
      await page.setViewportSize({ width, height: 960 });
      const bar = page.locator(".canvas-actionbar");
      const compare = await bar.locator(".comparison-toggle").boundingBox();
      const output = await bar.locator(".canvas-toolbar").boundingBox();
      expect(
        compare.x + compare.width <= output.x + 1 ||
          compare.y + compare.height <= output.y + 1,
        "Compare and render controls overlap at " + width,
      ).toBe(true);
    }
    const loadedAfterPlanning = models.length;
    for (const width of [1251, 1250, 1024]) {
      await page.setViewportSize({ width, height: 960 });
      for (const switchLanguage of [toChinese, toEnglish]) {
        await switchLanguage();
        for (const action of ["undo", "redo"]) {
          const control = page.locator('.canvas-toolbar [data-action="' + action + '"]');
          await expect(control).toHaveCount(1);
          await expect(control).toBeVisible({ visible: width > 1250 });
        }
      }
    }
    await page.setViewportSize({ width: 1440, height: 960 });
    expect(models).toHaveLength(loadedAfterPlanning);
    await button("Activity").click();
    await expect(page.locator(".task-progress-heading")).toContainText(
      "Generation complete",
    );
    await page.screenshot({
      path: "data/visual-review/bilingual/activity.png",
    });
    await expect(page.locator(".activity-list")).toContainText(
      "The 3D model is ready in your workspace.",
    );
    await button("Deliverables").click();
    await expect(button("Download latest package")).toBeVisible();
    const report = page.getByRole("link", { name: "View report / Export PDF" });
    await expect(report).toHaveAttribute("href", path + "/report?lang=en");
    const opened = page.waitForEvent("popup");
    await report.click();
    const reportPage = await opened;
    await expect(reportPage.locator("html")).toHaveAttribute("lang", "en");
    await expect(reportPage.locator("h1")).toHaveText("客厅 · Living Room");
    await expect(
      reportPage.getByRole("heading", { name: "Furniture list" }),
    ).toBeVisible();
    await reportPage.close();
    const draftKey = "habitat-edit:" + created.id;
    const previousDraft = await page.evaluate((key) => {
      const saved = localStorage.getItem(key);
      localStorage.setItem(key, JSON.stringify({ version: 2, document: { layout: {} } }));
      return saved;
    }, draftKey);
    await button("Download latest package").click();
    await expect(button("Check again")).toBeVisible();
    await expect(page.locator(".deliverables-page .form-error")).toContainText(
      "Invalid draft format",
    );
    await page.evaluate(([key, saved]) => {
      if (saved == null) localStorage.removeItem(key);
      else localStorage.setItem(key, saved);
    }, [draftKey, previousDraft]);
    await button("Check again").click();
    await expect(button("Check again")).toHaveCount(0);
    await expect(page.locator(".deliverables-page .form-error")).toHaveCount(0);
    const download = page.waitForEvent("download");
    const bundle = page.waitForResponse(base + path + "/bundle?lang=en");
    await button("Download latest package").click();
    expect((await bundle).ok()).toBe(true);
    expect(await (await download).failure()).toBeNull();
    await toChinese();
    await expect(
      page.getByRole("link", { name: "查看报告 / 导出 PDF" }),
    ).toHaveAttribute("href", path + "/report");
    await toEnglish();
    await button("Activity").click();
    await toChinese();
    await expect(page.locator(".task-progress-heading")).toContainText(
      "生成完成",
    );
    await page.reload();
    await expect(page.locator("html")).toHaveAttribute("lang", "zh-CN");
    await expect(page.locator(".task-progress-heading")).toContainText(
      "生成完成",
    );
    const restored = await (await page.request.get(base + path)).json();
    expect(restored.updated_at).toBe(job.updated_at);
    expect(restored.result.consistency).toEqual(job.result.consistency);
    expect(writes.filter((p) => p.startsWith("/api/jobs"))).toEqual([
      "/api/jobs",
    ]);

    await page.goto(base + "/#new-roam");
    await toEnglish();
    await button("Use sample plan").click();
    await page.getByRole("radio", { name: "Review plan first" }).check();
    await button("Read floor plan").click();
    await expect(button("Confirm and build white model")).toBeEnabled({
      timeout: 60000,
    });
    await expect(page.getByRole("heading", { level: 1 })).toContainText(
      "Sample floor plan",
    );
    const reviewNotice = page.locator(".review-status-warning p");
    await expect(reviewNotice).toContainText("The local review could not verify a correction.");
    await page.screenshot({ path: "data/visual-review/bilingual/review.png" });
    await toChinese();
    await expect(reviewNotice).toContainText("局部复核未能确认修正");
    await expect(button("确认并生成白模")).toBeEnabled();
    await toEnglish();
    await button("Confirm and build white model").click();
    await expect(page.locator(".roam-rooms button").first()).toBeVisible({
      timeout: 120000,
    });
    const brief = page.locator("#roam-prompt");
    await button("Style and views").click();
    await expect(brief).toHaveValue(/light oak flooring/);
    await page.locator("#roam-style").selectOption({ label: "Modern walnut" });
    await expect(brief).toHaveValue(/dark walnut furniture/);
    await toChinese();
    await expect(page.locator("#roam-style")).toHaveValue("modernWalnut");
    await expect(brief).toHaveValue(/深胡桃木家具/);
    await brief.fill("Keep the 原木桌");
    await expect(
      page.getByRole("group", { name: "切换房间", exact: true }),
    ).toBeVisible();
    expect(writes.filter((p) => p === "/api/jobs")).toHaveLength(2);
    expect(writes.filter((p) => p.endsWith("/confirm-structure"))).toHaveLength(
      1,
    );
    await toEnglish();
    await expect(brief).toHaveValue("Keep the 原木桌");
    const catalog = page.waitForResponse(
      (response) => response.url() === base + "/api/library/assets",
      { timeout: 60000 },
    );
    await page.goto(base + "/?assetType=models#library");
    expect((await catalog).ok()).toBe(true);
    await checkControls(".library-actions > button", [320, 390, 600]);
    const search = page.locator(".library-search input").first();
    await page
      .getByLabel("Furniture category", { exact: true })
      .selectOption({ label: "Desks" });
    await search.fill("standing desk");
    const selection = page.locator(".library-selection h2");
    await expect(selection).toHaveText("Dual-motor standing desk");
    await expect(
      page.locator(".library-inspector .diy-preview-wrap"),
    ).toHaveAttribute("aria-busy", "false", { timeout: 30000 });
    await page
      .locator(".library-card img")
      .first()
      .evaluate((image) => image.decode());
    await page.screenshot({ path: "data/visual-review/bilingual/library.png" });
    await toChinese();
    await expect(search).toHaveValue("standing desk");
    await expect(page.getByLabel("家具品类", { exact: true })).toHaveValue(
      "desk",
    );
    expect(new URL(page.url()).searchParams.get("family")).toBe("desk");
    await expect(selection).toHaveText("双电机升降办公桌");
    await search.fill("升降办公桌");
    await toEnglish();
    await expect(selection).toHaveText("Dual-motor standing desk");
    await button("White model templates").click();
    await page.getByLabel("Search white model furniture").fill("Bunk bed");
    await button("View white model of Bunk bed").click();
    await expect(page.getByRole("dialog")).toContainText("Reference size");
    await button("Close").click();
    await button("Back to 3D models").click();
    await button("Finishes").click();
    await page.getByLabel("Search materials").fill("light oak veneer");
    await expect(page.locator(".material-inspector h2")).toHaveText(
      "Light oak veneer",
    );
    await button("Building elements").click();
    await page.getByLabel("Search building elements").fill("wide passage");
    await expect(page.locator(".architecture-inspector h2")).toHaveText(
      "Wide open passage",
    );
    const widthInput = page.getByLabel("Opening width", { exact: true });
    await widthInput.fill("2.1");
    await toChinese();
    await expect(page.getByLabel("构件开口宽度")).toHaveValue("2.1");
    await toEnglish();
    await expect(widthInput).toHaveValue("2.1");
    await button("Lighting").click();
    await page.getByLabel("Search lights").fill("pendant");
    await expect(page.locator(".lighting-inspector h2")).toHaveText(
      "Opal glass pendant",
    );
    await toChinese();
    await expect(page.locator(".lighting-inspector h2")).toHaveText(
      "乳白玻璃吊灯",
    );
    await toEnglish();
    const writesBeforeSettings = writes.length;
    await page.goto(base + "/#ai");
    await expect(
      page.getByLabel("LayoutLens local floor plan assistant"),
    ).toBeVisible({ timeout: 30000 });
    await page
      .locator(".ai-provider-cards button")
      .filter({ hasText: "DeepSeek API" })
      .click();
    const keyField = page.locator("#ai-api-key");
    await keyField.fill("local-test-input");
    await toChinese();
    await expect(keyField).toHaveValue("local-test-input");
    await expect(keyField).toHaveAttribute("type", "password");
    await toEnglish();
    await expect(keyField).toHaveValue("local-test-input");
    await keyField.clear();
    await page.screenshot({
      path: "data/visual-review/bilingual/settings.png",
    });
    expect(writes.slice(writesBeforeSettings)).toEqual([]);
    await page.goto(base + "/#help");
    await page.getByText("Local data and backups", { exact: true }).click();
    await expect(button("Back up on next launch")).toBeVisible();
    await toChinese();
    await expect(button("下次启动备份")).toBeVisible();
    await toEnglish();
    await page.goto(base + "/#new-model");
    await expect(button("Generate 3D model")).toBeVisible();
    await toChinese();
    await page.reload();
    await expect(button("生成 3D 模型")).toBeVisible();
    await toEnglish();

    await page.goto(base + "/?diyMode=furniture#diy");
    await button("Dining chair").click();
    const assetName = page.getByLabel("DIY asset name", { exact: true });
    await assetName.fill("餐椅 · My chair");
    await button("Dining chair").click();
    const discardPrompt = page.locator(".diy-confirm");
    await expect(discardPrompt).toContainText("Discard unsaved changes");
    await toChinese();
    await expect(discardPrompt).toContainText("舍弃未保存修改");
    await toEnglish();
    await expect(discardPrompt).toContainText("You have unsaved changes. Continue?");
    await discardPrompt.getByRole("button", { name: "Back to editing" }).click();
    await toChinese();
    await expect(page.getByLabel("DIY 素材名称", { exact: true })).toHaveValue(
      "餐椅 · My chair",
    );
    await toEnglish();
    await expect(assetName).toHaveValue("餐椅 · My chair");
    await page.screenshot({
      path: "data/visual-review/bilingual/furniture.png",
    });

    for (const category of ["walls", "floor"]) {
      await page.goto(base + "/?diyMode=" + category + "#diy");
      await page
        .getByLabel("AI material description", { exact: true })
        .fill("Walnut 胡桃木");
      await toChinese();
      await expect(page.getByLabel("AI 材质描述", { exact: true })).toHaveValue(
        "Walnut 胡桃木",
      );
      await toEnglish();
      await page.getByRole("tab", { name: "Use a sample" }).click();
      await expect(
        page.locator(".surface-base-grid strong").first(),
      ).toBeVisible();
      await checkControls(
        ".surface-studio-layout, .surface-base-grid button",
        [320, 701, 1024],
      );
      await page.screenshot({
        path: "data/visual-review/bilingual/" + category + ".png",
      });
    }
    await page.goto(base + "/?diyMode=gaussian#diy");
    await expect(page.locator(".gs-stage")).toHaveAttribute(
      "data-rendered",
      "true",
      { timeout: 60000 },
    );
    await toChinese();
    await expect(page.getByLabel("作品名称", { exact: true })).toHaveValue(
      "青绿扶手椅示例",
    );
    await toEnglish();
    await expect(page.getByLabel("Design name", { exact: true })).toHaveValue(
      "Teal armchair sample",
    );
    await button("Orbit capture").click();
    await page.getByLabel("Design name", { exact: true }).fill("原图 · Chair");
    await toChinese();
    await expect(page.getByLabel("作品名称", { exact: true })).toHaveValue(
      "原图 · Chair",
    );
    await expect(page.getByLabel("环拍照片或视频")).toHaveCount(1);
    await toEnglish();
    await expect(page.getByLabel("Orbit photos or video")).toHaveCount(1);
    await page.screenshot({
      path: "data/visual-review/bilingual/gaussian.png",
    });
    await button("History").click();
    await expect(
      page.getByRole("dialog").getByText(/No designs yet/),
    ).toBeVisible();
    await page.keyboard.press("Escape");
    await button("Single photo").click();
    await page.locator(".gs-upload").evaluate((node) => {
      const dataTransfer = new DataTransfer();
      dataTransfer.items.add(
        new File(["invalid"], "chair.txt", { type: "text/plain" }),
      );
      node.dispatchEvent(
        new DragEvent("drop", { bubbles: true, dataTransfer }),
      );
    });
    const uploadError = page.locator(".gs-error[role=alert]");
    await expect(uploadError).toHaveText(
      "Drop one JPG, PNG or WebP furniture photo.",
    );
    await toChinese();
    await expect(uploadError).toHaveText(
      "请拖入一张 JPG、PNG 或 WebP 家具照片。",
    );
    await toEnglish();
    await expect(uploadError).toHaveText(
      "Drop one JPG, PNG or WebP furniture photo.",
    );
    const { promise, resolve } = Promise.withResolvers();
    let submittedPhotos = 0;
    await page.route("**/api/diy/gaussian/single", async (route) => {
      submittedPhotos++;
      await promise;
      await route.abort();
    });
    await page.route("**/api/diy/gaussian/single/progress/*", (route) =>
      route.fulfill({ json: { stage: "shape" } }),
    );
    await page.route("**/api/diy/gaussian/single/cancel/*", (route) =>
      route.fulfill({ json: { cancelled: true } }),
    );
    try {
      await page.getByLabel("Single furniture photo").setInputFiles({
        name: "chair.png",
        mimeType: "image/png",
        buffer: await page.locator(".gs-stage").screenshot(),
      });
      const progress = page.locator(".gs-photo-progress");
      await expect(progress).toContainText("Reconstructing shape");
      await toChinese();
      await expect(progress).toContainText("正在重建家具形状");
      await toEnglish();
      await progress.getByRole("button", { name: "Cancel" }).click();
      await expect(progress).toHaveCount(0);
      expect(submittedPhotos).toBe(1);
      await expect(page.getByLabel("Design name", { exact: true })).toHaveValue(
        "原图 · Chair",
      );
    } finally {
      resolve();
    }
    await page.goto(base + "/#effects");
    await expect(
      page.getByRole("button", { name: /^My renders/ }),
    ).toBeVisible();
    await page.screenshot({ path: "data/visual-review/bilingual/renders.png" });
    // Exercise long English labels and six real effort IDs without creating a job.
    const efforts = ["none", "minimal", "low", "medium", "high", "xhigh"];
    await page.route("**/api/models?*", (route) =>
      route.fulfill({
        json: {
          default_model: "wide",
          items: [
            {
              id: "wide",
              name: "Vision model with a very long display name for narrow screens",
              supports_image: true,
              efforts,
              default_effort: "medium",
            },
          ],
        },
      }),
    );
    await page.goto(base + "/#new-model");
    await page.reload();
    const levels = page.locator(".generation-ai .effort-options");
    await expect(levels.getByRole("radio")).toHaveCount(efforts.length);
    for (const width of [360, 768, 1024, 1440]) {
      await page.setViewportSize({ width, height: 960 });
      await expect(levels.getByRole("radio", { name: "Medium" })).toBeChecked();
      expect(
        await levels.evaluate((node) => {
          const labels = [...node.querySelectorAll("span")];
          return (
            node.scrollWidth <= node.clientWidth &&
            labels.every(
              (label) =>
                label.scrollWidth <= label.clientWidth &&
                label.offsetHeight <= 40,
            )
          );
        }),
        "Effort labels at " + width,
      ).toBe(true);
      expect(
        await page.evaluate(() => document.documentElement.scrollWidth),
      ).toBeLessThanOrEqual(width);
    }
    await levels.getByRole("radio", { name: "Very high" }).check();
    await toChinese();
    await expect(levels.getByRole("radio", { name: "很高" })).toBeChecked();
    await toEnglish();
    await expect(
      levels.getByRole("radio", { name: "Very high" }),
    ).toBeChecked();
    await page
      .locator(".generation-ai")
      .screenshot({ path: "data/visual-review/bilingual/model-options.png" });
    await page.route("**/api/client-access?*", (route) => route.abort());
    await page.goto(base + "/#help");
    await page.reload();
    const notice = page.locator(".connection-notice strong");
    await expect(notice).toHaveText("Workspace service unavailable.");
    await toChinese();
    await expect(notice).toHaveText("暂时无法连接工作台服务。");
    await toEnglish();
    await expect(notice).toHaveText("Workspace service unavailable.");
    expect(errors).toEqual([]);
    console.log(
      "通过双语创建、初稿复用、历史恢复、漫游单次核对、素材筛选、AI 接入、帮助、家具与墙地面 DIY、高斯环拍及效果图验收",
    );
  } finally {
    await browser.close();
  }
}
