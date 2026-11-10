import assert from "node:assert/strict";
import { createServer } from "node:http";
import { createRequire } from "node:module";
import { readFile, mkdir, writeFile } from "node:fs/promises";
import { resolve, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { buildBrowser } from "../../../../scripts/toolchain/browser-build.mjs";
const directory = dirname(fileURLToPath(import.meta.url));
const root = resolve(directory, "../../../..");
const ui = resolve(root, "packages/assistant-ui");
const require = createRequire(resolve(root, "apps/desktop/package.json"));
const { chromium, expect } = require("@playwright/test");
const ts = createRequire(resolve(ui, "package.json"))("typescript");
const output = resolve(root, "target/conversation-actions");
await mkdir(output, { recursive: true });
const source = ts.createSourceFile(
  "fixtures.tsx",
  await readFile(resolve(ui, "test/client-renderer.test.tsx"), "utf8"),
  ts.ScriptTarget.Latest,
  true,
  ts.ScriptKind.TSX,
);
const fixtures = ["baseSnapshot", "completedSnapshot"]
  .map(
    (name) =>
      `export ${source.statements.find((node) => ts.isFunctionDeclaration(node) && node.name?.text === name).getText(source)}`,
  )
  .join("\n");
const bundle = await buildBrowser({
  root: ui,
  entry: resolve(directory, "fixture.tsx"),
  outDir: resolve(output, "build"),
  write: false,
  plugins: [
    {
      name: "fixture-source",
      resolveId(id) {
        if (id.endsWith("/fixture-source.js"))
          return resolve(ui, "test/conversation-action-fixture.tsx");
      },
      load(id) {
        if (id.endsWith("/test/conversation-action-fixture.tsx")) return fixtures;
      },
    },
  ],
});
const javascript = bundle.output.find((file) => file.fileName.endsWith(".js")).text;
const stylesheet = bundle.output.find((file) => file.fileName.endsWith(".css")).text;
const host = await import(resolve(root, "apps/assistant-host/src/web-host/response.ts"));
const server = createServer((req, res) => {
  if (req.url === "/app.js") return host.sendJavascript(res, javascript);
  if (req.url === "/app.css") return host.sendCss(res, stylesheet);
  host.sendHtml(
    res,
    '<!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><link rel="stylesheet" href="/app.css"></head><body><div id="root"></div><script src="/app.js"></script></body></html>',
  );
});
await new Promise((done) => server.listen(0, "127.0.0.1", done));
const browser = await chromium.launch({ channel: "chrome", headless: true });
const receipts = [];
try {
  for (const width of [1440, 768, 390])
    for (const theme of ["light", "dark"]) {
      const locale = theme === "light" ? "zh-CN" : "en";
      const context = await browser.newContext({
        viewport: { width, height: 900 },
        hasTouch: width === 390,
        reducedMotion: "reduce",
      });
      const page = await context.newPage();
      const errors = [];
      page.on("pageerror", (error) => {
        errors.push(error.message);
        console.error("Page error", error.stack);
      });
      await page.addInitScript(() => {
        window.csp = [];
        document.addEventListener("securitypolicyviolation", (event) =>
          window.csp.push({
            directive: event.effectiveDirective,
            blocked: event.blockedURI,
            styles: [...document.querySelectorAll("style")].map((node) => node.textContent),
          }),
        );
      });
      const url = `http://127.0.0.1:${server.address().port}/?theme=${theme}&locale=${locale}`;
      await page.goto(url);
      const composer = page.locator("[data-ui-composer] textarea");
      await composer.fill("Keep the main draft / 保留草稿");
      const menu = async (action) => {
        await page.locator('[data-ui-action="open-add-menu"]').click();
        await page
          .locator(`[data-ui-add-menu][data-state="open"] [data-ui-action="${action}"]`)
          .click();
        await expect(page.locator("[data-ui-add-menu]")).toBeHidden();
      };
      await menu("toggle-plan-mode");
      await expect(page.locator("[data-ui-plan-mode]")).toBeVisible();
      assert.equal(await page.locator("[data-ui-conversation-action-panel]").count(), 0);
      await expect(composer).toHaveValue("Keep the main draft / 保留草稿");
      await menu("open-goal");
      await expect(page.locator("[data-ui-goal-mode]")).toBeVisible();
      await expect(page.locator("[data-ui-plan-mode]")).toHaveCount(0);
      await expect(composer).toHaveValue("Keep the main draft / 保留草稿");
      assert.equal(await page.locator("[data-ui-conversation-action-panel]").count(), 0);
      await composer.fill("Refine the composer / 完善对话输入体验");
      await page.screenshot({ path: resolve(output, `${width}-${theme}-goal.png`) });
      await page.locator('[data-ui-composer] button[type="submit"]').click();
      await expect(page.locator("[data-ui-goal-progress]")).toBeVisible();
      await expect(composer).toHaveValue("");
      await page.locator("[data-ui-goal-progress] button").first().click();
      await expect(page.locator("[data-ui-goal-history]")).not.toHaveAttribute("open");
      await expect(page.locator("[data-ui-goal-form]")).toHaveCount(0);
      if (width < 1100) {
        await expect(page.locator("[data-ui-conversation-action-panel]")).toHaveAttribute(
          "aria-modal",
          "true",
        );
        const close = page.locator("[data-ui-close-action]");
        await close.focus();
        await page.keyboard.press("Shift+Tab");
        assert(
          await page
            .locator("[data-ui-conversation-action-panel]")
            .evaluate((node) => node.contains(document.activeElement)),
        );
      }
      await page.screenshot({ path: resolve(output, `${width}-${theme}-details.png`) });
      await page.locator("[data-ui-close-action]").click();
      await expect(page.locator('[data-ui-action="open-add-menu"]')).toBeFocused();
      await composer.fill("Keep the main draft / 保留草稿");
      await page.locator('[data-ui-goal-progress] [data-ui-action="pause-goal"]').click();
      await expect(page.locator("[data-ui-goal-progress]")).toHaveAttribute(
        "data-ui-goal-state",
        "paused",
      );
      await menu("open-aside");
      await page
        .locator("[data-ui-side-query-form] textarea")
        .fill("How should we preserve drafts?");
      await page.locator('[data-ui-side-query-form] button[type="submit"]').click();
      await expect(page.locator("[data-ui-side-query-answer] strong")).toHaveText(
        "Keep the main draft.",
      );
      await page.screenshot({ path: resolve(output, `${width}-${theme}-aside.png`) });
      await page.locator('[data-ui-action="adopt-side-query"]').click();
      await expect(composer).toBeFocused();
      assert(
        (await composer.inputValue()).startsWith(
          "Keep the main draft / 保留草稿\n\nHow should we preserve drafts?",
        ),
      );
      const ledger = await page.evaluate(() => window.conversationActionsProof.actions());
      assert.deepEqual(
        ledger.map((action) => action.type),
        ["start-goal", "pause-goal", "start-side-query"],
      );
      await page.goto(url + "&scenario=plan");
      await expect(page.locator('[data-ui-action="implement-conversation-plan"]')).toBeVisible();
      assert(
        !(await page.locator("[data-ui-conversation-timeline]").innerText()).includes(
          "<proposed_plan>",
        ),
      );
      await page.screenshot({ path: resolve(output, `${width}-${theme}-plan.png`) });
      await expect(page.locator("[data-ui-plan-mode]")).toBeVisible();
      await composer.fill("Keep the next question / 保留下一个问题");
      await page.locator('[data-ui-action="implement-conversation-plan"]').click();
      await expect(page.locator('[data-ui-action="implement-conversation-plan"]')).toHaveCount(0);
      await expect(page.locator("[data-ui-plan-mode]")).toHaveCount(0);
      await expect(page.locator("[data-ui-plan-confirmation]")).toHaveText(locale === "zh-CN" ? "按此计划执行" : "Implement this plan");
      await expect(composer).toHaveValue("Keep the next question / 保留下一个问题");
      await page.screenshot({ path: resolve(output, `${width}-${theme}-execution.png`) });
      const execution = await page.evaluate(() => window.conversationActionsProof.actions());
      assert.equal(execution.length, 1);
      assert.equal(execution[0].type, "execute-plan-proposal");
      assert.equal(execution[0].input.expectedRevision, 1);
      await page.reload();
      await expect(page.locator("[data-ui-plan-mode]")).toHaveCount(0);
      await expect(page.locator('[data-ui-action="implement-conversation-plan"]')).toHaveCount(0);
      await expect(page.locator("[data-ui-plan-confirmation]")).toHaveText(locale === "zh-CN" ? "按此计划执行" : "Implement this plan");
      assert.deepEqual(await page.evaluate(() => window.conversationActionsProof.actions()), []);
      assert.equal(
        await page.evaluate(() => document.documentElement.scrollWidth > innerWidth),
        false,
      );
      assert.deepEqual(errors, []);
      const csp = await page.evaluate(() => window.csp);
      const radixStyle =
        "[data-radix-scroll-area-viewport]{scrollbar-width:none;-ms-overflow-style:none;-webkit-overflow-scrolling:touch;}[data-radix-scroll-area-viewport]::-webkit-scrollbar{display:none}";
      for (const violation of csp)
        assert.deepEqual(violation, {
          directive: "style-src-elem",
          blocked: "inline",
          styles: [radixStyle],
        });
      await page.goto(url + "&scenario=fresh");
      await page.locator('[data-ui-action="open-add-menu"]').click();
      await expect(page.locator('[data-ui-action="open-aside"]')).toHaveCount(0);
      await page
        .locator('[data-ui-add-menu][data-state="open"] [data-ui-action="toggle-plan-mode"]')
        .click();
      await expect(page.locator("[data-ui-plan-mode]")).toBeVisible();
      await menu("open-goal");
      await composer.fill("A fresh goal / 新对话目标");
      await page.locator('[data-ui-composer] button[type="submit"]').click();
      await expect(page.locator("[data-ui-goal-progress]")).toBeVisible();
      const first = await page.evaluate(() => window.conversationActionsProof.actions());
      assert.equal(first.length, 1);
      assert.equal(first[0].type, "start-goal");
      assert.equal(first[0].input.sessionId, undefined);
      await page.screenshot({ path: resolve(output, `${width}-${theme}-fresh.png`) });
      await page.goto(url + "&scenario=questions");
      const card = page.locator('[data-ui-user-input]');
      const submit = card.locator('button[type="submit"]');
      await expect(card).toBeVisible();
      await expect(page.locator('[data-ui-composer-surface]')).toBeHidden();
      await expect(card.locator('input:checked')).toHaveCount(0);
      await expect(submit).toBeDisabled();
      await page.screenshot({ path: resolve(output, `${width}-${theme}-question.png`) });
      await card.locator('input[value="all"]').check();
      await card.locator('button[aria-label]').click();
      await expect(card).toHaveCount(0);
      await page.locator('[data-ui-user-input-collapsed] button').first().click();
      await expect(card.locator('input[value="all"]')).toBeChecked();
      await submit.click();
      await expect(card.locator('h2')).toBeFocused();
      await expect(submit).toBeDisabled();
      await card.locator('textarea').fill('保留权限边界 / Keep permission boundaries');
      await expect(submit).toBeEnabled();
      await page.screenshot({ path: resolve(output, `${width}-${theme}-question-text.png`) });
      assert.deepEqual(await page.evaluate(() => window.conversationActionsProof.actions()), []);
      assert.equal(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth), false);
      await submit.click();
      await expect(card).toHaveCount(0);
      await expect(composer).toBeVisible();
      const answers = await page.evaluate(() => window.conversationActionsProof.actions());
      assert.equal(answers.length, 1);
      assert.deepEqual(answers[0], { type: 'answer-conversation-question', input: { sessionId: 'session_react', requestId: 'question-proof', response: {
        status: 'answered', answers: [{ questionId: 'scope', optionId: 'all' }, { questionId: 'notes', text: '保留权限边界 / Keep permission boundaries' }],
      } } });
      receipts.push({
        width,
        theme,
        locale,
        screenshots: 8,
        actions: ledger.length,
        pageErrors: 0,
        knownBlockedRadixStyles: csp.length,
      });
      await context.close();
    }
  await writeFile(resolve(output, "receipt.json"), JSON.stringify({ ok: true, receipts }, null, 2));
  console.log(
    JSON.stringify({
      ok: true,
      configurations: receipts.length,
      screenshots: receipts.length * 8,
      output,
    }),
  );
} finally {
  await browser.close();
  await new Promise((done) => server.close(done));
}
