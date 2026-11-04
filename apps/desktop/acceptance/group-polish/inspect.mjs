import assert from "node:assert/strict";
import { createServer } from "node:http";
import { mkdtemp, readFile, writeFile, mkdir, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { chromium, expect } from "@playwright/test";
import { buildBrowser } from "../../../../scripts/toolchain/browser-build.mjs";
import {
  sendHtml,
  sendCss,
  sendJavascript,
} from "../../../assistant-host/src/web-host/response.ts";
const here = dirname(fileURLToPath(import.meta.url));
const assets = await mkdtemp(join(tmpdir(), "wanex-group-polish-")),
  output = resolve(process.argv[2] ?? "target/group-polish-browser");
await mkdir(output, { recursive: true });
let browser, server, active;
const evidence = [];
try {
  await buildBrowser({
    root: resolve(here, "../../../../packages/assistant-ui"),
    entry: join(here, "fixture.tsx"),
    outDir: assets,
  });
  const script = await readFile(join(assets, "app.js"), "utf8"),
    css = await readFile(join(assets, "app.css"), "utf8");
  server = createServer((request, response) => {
    if (request.url === "/app.js") return sendJavascript(response, script);
    if (request.url === "/app.css") return sendCss(response, css);
    sendHtml(
      response,
      '<!doctype html><html><head><meta name="viewport" content="width=device-width,initial-scale=1"><link rel="stylesheet" href="/app.css"></head><body><div id="root"></div><script src="/app.js"></script></body></html>',
    );
  });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  browser = await chromium.launch({ channel: "chrome", headless: true, ignoreDefaultArgs: ["--hide-scrollbars"] });
  for (const width of [1440, 768, 390])
    for (const theme of ["light", "dark"]) {
      const locale = theme === "light" ? "en" : "zh-CN",
        context = await browser.newContext({
          viewport: { width, height: 950 },
          isMobile: width === 390,
          hasTouch: width === 390,
        });
      const page = await context.newPage();
      active = page;
      const errors = [],
        external = [];
      page.on("pageerror", (error) => errors.push(error.message));
      page.on("request", (request) => {
        if (!request.url().startsWith("http://127.0.0.1:")) external.push(request.url());
      });
      await page.addInitScript(() => {
        window.violations = [];
        document.addEventListener("securitypolicyviolation", (event) =>
          window.violations.push({
            directive: event.effectiveDirective,
            blocked: event.blockedURI,
            styles: [...document.querySelectorAll("style")].map((node) => node.textContent),
          }),
        );
      });
      const response = await page.goto(
        `http://127.0.0.1:${server.address().port}/?theme=${theme}&locale=${locale}`,
      );
      assert.match(response.headers()["content-security-policy"], /style-src 'self'/);
      const dialog = page.locator("[data-ui-team-create-dialog]"),
        checks = dialog.locator('input[type="checkbox"]');
      await expect(checks).toHaveCount(8);
      await expect(dialog.locator("[data-ui-team-mode]")).toBeVisible();
      await checks.first().focus();
      await page.keyboard.press("Space");
      await expect(checks.first()).toBeChecked();
      assert.equal(
        await checks.first().evaluate((node) => getComputedStyle(node).borderRadius),
        "5px",
      );
      const search = dialog.locator('input[type="search"]');
      await search.fill("Analyst");
      await expect(checks).toHaveCount(1);
      await checks.first().check();
      await expect(dialog.locator("[data-ui-member-count]")).toContainText("2 / 8");
      await search.fill("");
      await expect(dialog.locator("input:checked")).toHaveCount(2);
      await dialog.locator("form>label input").fill("Evidence review");
      const modes = dialog.locator("[data-ui-team-mode] button");
      await modes.nth(1).click();
      await expect(dialog.getByRole("combobox")).toBeVisible();
      await checks.nth(1).check();
      const selectedRows = dialog.locator("[data-ui-team-member-picker] label:has(input:checked)");
      const firstRow = await selectedRows.nth(0).boundingBox(),
        secondRow = await selectedRows.nth(1).boundingBox();
      assert(
        secondRow.y - (firstRow.y + firstRow.height) >= 6,
        "Adjacent selected members need visible separation",
      );
      await page.screenshot({ path: join(output, `${width}-${theme}-${locale}-create.png`) });
      await checks.nth(1).uncheck();
      assert(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
      await dialog.locator('[data-ui-action="new-group-assistant"]').click();
      await expect(
        dialog.getByRole("button", { name: /^(Back to group|返回群组)$/ }),
      ).toBeVisible();
      const ruleInput = dialog.locator('input[type="file"]');
      await ruleInput.setInputFiles({
        name: "AGENTS.md",
        mimeType: "text/markdown",
        buffer: Buffer.from("Imported rules"),
      });
      await expect(dialog.locator("#assistant-rules")).toHaveValue("Imported rules");
      await dialog.getByRole("button", { name: /^(Undo|撤销)$/ }).click();
      await expect(dialog.locator("#assistant-rules")).toHaveValue("");
      for (const iconName of ["FileImport", "FileExport", "ArrowLeft"]) {
        const button = dialog.locator(`button:has([data-ui-icon="${iconName}"])`);
        await expect(button).toHaveCount(1);
        assert(
          await button.evaluate(
            (node) =>
              ["flex", "inline-flex"].includes(getComputedStyle(node).display) &&
              getComputedStyle(node).alignItems === "center",
          ),
        );
      }
      await dialog.evaluate((node) => {
        node.scrollTop = 0;
      });
      await page.screenshot({ path: join(output, `${width}-${theme}-${locale}-assistant.png`) });
      const beforeAvatar = await dialog.evaluate((node) => ({
        left: node.getBoundingClientRect().left,
        width: node.getBoundingClientRect().width,
        contentWidth: node.clientWidth,
        top: node.scrollTop,
      }));
      await dialog.locator("[data-ui-avatar-edit]").click();
      const nestedAvatar = page.locator("[data-ui-avatar-picker]");
      await expect(nestedAvatar).toBeVisible();
      const backdrop = await nestedAvatar.evaluate((node) => {
        const overlay = node.previousElementSibling;
        const rect = overlay.getBoundingClientRect();
        return {
          left: rect.left,
          top: rect.top,
          right: rect.right,
          bottom: rect.bottom,
          viewportWidth: innerWidth,
          viewportHeight: innerHeight,
        };
      });
      assert.deepEqual(backdrop, {
        left: 0,
        top: 0,
        right: backdrop.viewportWidth,
        bottom: backdrop.viewportHeight,
        viewportWidth: backdrop.viewportWidth,
        viewportHeight: backdrop.viewportHeight,
      }, "Nested backdrop covers the viewport and the stable scrollbar gutter");
      const nestedScreenshot = await page.screenshot({ path: join(output, `${width}-${theme}-${locale}-nested-avatar.png`) });
      if (width >= 768) {
        // Native scrollbar hit testing is compositor-owned. Check the painted
        // gutter itself, not just transparent pseudo-element computed styles.
        const pixels = await page.evaluate(async (png) => {
          const image = await createImageBitmap(new Blob([new Uint8Array(png)], { type: "image/png" }));
          const canvas = new OffscreenCanvas(image.width, image.height);
          const context = canvas.getContext("2d");
          context.drawImage(image, 0, 0);
          const bounds = document.querySelector("[data-ui-team-create-dialog]").getBoundingClientRect();
          const scale = image.width / innerWidth;
          const pixel = (x) => Array.from(context.getImageData(
            Math.floor(x * scale), Math.floor((bounds.top + 64) * scale), 1, 1,
          ).data);
          const result = { gutter: pixel(bounds.right - 3), surface: pixel(bounds.right - 20) };
          image.close();
          return result;
        }, Array.from(nestedScreenshot));
        assert(pixels.gutter.every((channel, i) => Math.abs(channel - pixels.surface[i]) <= 2),
          `The scrollbar gutter must match the dimmed dialog surface: ${JSON.stringify(pixels)}`);
      }
      await page.keyboard.press("Escape");
      await expect(nestedAvatar).toHaveCount(0);
      await expect(dialog.locator("[data-ui-avatar-edit]")).toBeFocused();
      assert.deepEqual(await dialog.evaluate((node) => ({
        left: node.getBoundingClientRect().left,
        width: node.getBoundingClientRect().width,
        contentWidth: node.clientWidth,
        top: node.scrollTop,
      })), beforeAvatar, "Opening a nested dialog preserves outer layout and scroll position");
      await dialog.getByRole("button", { name: /^(Back to group|返回群组)$/ }).click();
      await expect(dialog.locator("input:checked")).toHaveCount(2);
      await expect(dialog.locator("form>label input")).toHaveValue("Evidence review");
      await page.emulateMedia({ forcedColors: "active" });
      assert.equal(
        await checks.first().evaluate((node) => getComputedStyle(node).appearance),
        "auto",
      );
      await page.emulateMedia({ forcedColors: "none" });
      await dialog.locator('button[type="submit"]').click();
      await expect(dialog).toHaveCount(0);
      const textarea = page.locator("[data-ui-team-composer] textarea");
      assert.equal(await textarea.evaluate((node) => getComputedStyle(node).resize), "none");
      const small = await textarea.evaluate((node) => node.clientHeight);
      await textarea.fill(Array.from({ length: 14 }, (_, i) => `Question ${i}`).join("\n"));
      assert((await textarea.evaluate((node) => node.clientHeight)) > small);
      assert((await textarea.evaluate((node) => node.clientHeight)) <= 180);
      await textarea.fill("Preserve my question");
      assert.equal(await textarea.evaluate((node) => node.clientHeight), small);
      await page.locator("[data-ui-team-composer-dock] > div button").click();
      await expect(page.locator("[data-setup]")).toBeVisible();
      await expect(textarea).toHaveValue("Preserve my question");
      await page.screenshot({ path: join(output, `${width}-${theme}-${locale}-composer.png`) });
      assert.deepEqual(errors, []);
      assert.deepEqual(external, []);
      const violations = await page.evaluate(() => window.violations);
      await writeFile(join(output, "blocked-styles.json"), JSON.stringify(violations, null, 2));
      const expectedBodyLock = {
        directive: "style-src-elem",
        blocked: "inline",
        styles: [
          "\n  .with-scroll-bars-hidden {\n   overflow: hidden !important;\n   padding-right: 0px !important;\n  }\n  body[data-scroll-locked] {\n    overflow: hidden !important;\n    overscroll-behavior: contain;\n    position: relative !important;\n    padding-left: 0px;\n    padding-top: 0px;\n    padding-right: 0px;\n    margin-left:0;\n    margin-top:0;\n    margin-right: 0px !important;\n    \n  }\n  \n  .right-scroll-bar-position {\n    right: 0px !important;\n  }\n  \n  .width-before-scroll-bar {\n    margin-right: 0px !important;\n  }\n  \n  .right-scroll-bar-position .right-scroll-bar-position {\n    right: 0 !important;\n  }\n  \n  .width-before-scroll-bar .width-before-scroll-bar {\n    margin-right: 0 !important;\n  }\n  \n  body[data-scroll-locked] {\n    --removed-body-scroll-bar-size: 0px;\n  }\n",
        ],
      };
      for (const violation of violations) assert.deepEqual(violation, expectedBodyLock);
      const base = `http://127.0.0.1:${server.address().port}/?theme=${theme}&locale=${locale}`;
      const validatePage = async () => {
        assert(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
        for (const violation of await page.evaluate(() => window.violations))
          assert.deepEqual(violation, expectedBodyLock);
      };
      await page.goto(`${base}&scenario=avatar`);
      await page.locator("[data-ui-avatar-edit]").click();
      const picker = page.locator("[data-ui-avatar-picker]");
      await expect(picker).toBeVisible();
      const pearl = picker.locator('[data-ui-avatar-choice="pearl"]');
      await expect(pearl).toHaveAccessibleName(
        locale === "zh-CN" ? "戴珍珠耳环的少女" : "Girl with a pearl earring",
      );
      assert.equal(
        await pearl.locator("span").evaluate((node) => node.getBoundingClientRect().height),
        18,
        "Short avatar names stay on one line",
      );
      assert.equal(
        await picker
          .locator('[role="radiogroup"]')
          .evaluate((node) => getComputedStyle(node).gridTemplateColumns.split(" ").length),
        width === 390 ? 3 : 4,
      );
      await expect(picker.locator('[data-ui-avatar="vangogh"]')).toHaveCount(2);
      const preview = picker.locator('[data-ui-avatar-preview]');
      for (const choice of await picker.getByRole('radio').all()) {
        await choice.click();
        await expect(preview).toHaveText(await choice.getAttribute('aria-label'));
      }
      await picker.locator('[data-ui-avatar-choice="vangogh"]').click();
      await page.screenshot({ path: join(output, `${width}-${theme}-${locale}-avatar.png`) });
      await page.keyboard.press("Escape");
      await expect(page.locator("[data-ui-avatar-edit]")).toBeFocused();
      await validatePage();
      await page.goto(`${base}&scenario=permissions`);
      await page.locator("[data-ui-permission-selector]").click();
      const permissionMenu = page.locator("[data-ui-permission-menu]");
      const selectedMode = permissionMenu.locator('[aria-checked="true"]'),
        otherMode = permissionMenu.locator('[data-ui-permission-mode="read_only"] button');
      await expect(selectedMode).toBeFocused();
      await otherMode.hover();
      assert.notEqual(
        await selectedMode.evaluate((node) => getComputedStyle(node).backgroundColor),
        await otherMode.evaluate((node) => getComputedStyle(node).backgroundColor),
        "Hover and selection remain distinct",
      );
      await expect(otherMode.locator("small")).toBeVisible();
      await expect(permissionMenu.locator('[role="menuitemradio"][title]')).toHaveCount(0);
      await page.screenshot({ path: join(output, `${width}-${theme}-${locale}-permissions.png`) });
      await page.keyboard.press("Escape");
      await expect(page.locator("[data-ui-permission-selector]")).toBeFocused();
      await validatePage();
      await page.goto(`${base}&scenario=details`);
      const details = page.locator("[data-ui-team-context]");
      await expect(details.locator('[data-ui-team-coordinator="true"]')).toHaveCount(1);
      await expect(details.locator("strong").filter({ hasText: "Researcher" })).toHaveCount(1);
      await expect(details.locator("[data-ui-team-member-form]")).toBeHidden();
      await expect(details.locator('[data-ui-action="open-team-sources"]')).toBeVisible();
      await page.screenshot({ path: join(output, `${width}-${theme}-${locale}-details.png`) });
      await details.locator("[data-ui-add-team-member]").click();
      await expect(details.locator('[data-ui-team-member-form] [role="combobox"]')).toBeFocused();
      await details.locator("[data-ui-cancel-member]").click();
      await expect(details.locator("[data-ui-add-team-member]")).toBeFocused();
      await details.locator("[data-ui-group-menu-trigger]").click();
      await page.getByRole("menuitem", { name: /^(Close group|关闭群组)$/ }).click();
      await expect(page.getByRole("alertdialog")).toBeVisible();
      await expect(page.getByRole("button", { name: /^(Keep open|保持打开)$/ })).toBeFocused();
      await page.keyboard.press("Escape");
      await expect(details.locator("[data-ui-group-menu-trigger]")).toBeFocused();
      await validatePage();
      await page.goto(`${base}&scenario=details&empty=1`);
      await page.locator("[data-ui-add-team-member]").click();
      await expect(page.locator("[data-ui-manage-assistants]")).toBeFocused();
      await expect(page.locator('[data-ui-team-member-form] [role="combobox"]')).toHaveCount(0);
      await page.screenshot({
        path: join(output, `${width}-${theme}-${locale}-empty-members.png`),
      });
      await page.locator("[data-ui-manage-assistants]").click();
      await expect(page.locator("[data-managed-assistants]")).toBeVisible();
      await validatePage();
      await page.goto(`${base}&scenario=details&full=1`);
      await page.locator("[data-ui-add-team-member]").click();
      await expect(page.locator("[data-ui-team-member-form]")).toContainText(
        locale === "zh-CN"
          ? "本群已达到 8 位助手的上限。"
          : "This group has reached its limit of 8 assistants.",
      );
      await expect(page.locator("[data-ui-manage-assistants]")).toHaveCount(0);
      await validatePage();
      assert.deepEqual(errors, []);
      assert.deepEqual(external, []);
      evidence.push({
        width,
        theme,
        locale,
        touch: width === 390,
        blockedBodyLockStyles: violations.length,
        csp: true,
        keyboard: true,
        search: true,
        undo: true,
        autoGrow: true,
        nestedScrollbarGutter: true,
        nativeScrollbarsVisible: true,
      });
      await context.close();
    }
  await writeFile(join(output, "result.json"), JSON.stringify({ passed: true, evidence }, null, 2));
  console.log(JSON.stringify({ passed: true, output, cases: evidence.length }));
} catch (error) {
  if (active && !active.isClosed())
    await active.screenshot({ path: join(output, "failure.png") }).catch(() => {});
  throw error;
} finally {
  await browser?.close();
  await new Promise((resolve) => (server ? server.close(resolve) : resolve()));
  await rm(assets, { recursive: true, force: true });
}
