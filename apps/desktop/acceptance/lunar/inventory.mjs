import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { mkdir, readFile, readdir, writeFile } from "node:fs/promises";
import { createRequire } from "node:module";
import { resolve, join } from "node:path";
import { pathToFileURL } from "node:url";

// Inventory is deliberately separate from acceptance. Finding a component or
// recording a screenshot must never upgrade it to visually verified.
const [designDirectory, outputDirectory] = process.argv.slice(2);
assert(designDirectory && outputDirectory, "Usage: inventory.mjs <approved-design-directory> <output-directory>");
const output = resolve(outputDirectory);
await mkdir(output, { recursive: true });
const require = createRequire(resolve("apps/desktop/package.json"));
const { chromium } = require("@playwright/test");
const ts = createRequire(resolve("package.json"))("typescript");
const browser = await chromium.launch({ channel: "chrome", headless: true });
const evidence = { sources: [], menus: [], dialogs: [], settings: [], systemSections: [], conversations: [], productionLayers: [], productionSelectors: [], nativeControls: [], errors: [], externalRequests: [] };

// Include product-only paths too: an import conflict or discarded draft is not
// exempt from review merely because the prototype has no dedicated dialog ID.
for (const directory of ["packages/assistant-ui/src/ui", "apps/desktop/src/renderer"]) {
  const entries = await readdir(resolve(directory), { recursive: true, withFileTypes: true });
  for (const entry of entries.filter(entry => entry.isFile() && entry.name.endsWith(".tsx"))) {
    const path = join(entry.parentPath, entry.name);
    const source = await readFile(path, "utf8");
    const file = ts.createSourceFile(path, source, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
    const relative = path.slice(resolve(".").length + 1);
    const properties = node => Object.fromEntries(node.attributes.properties.filter(ts.isJsxAttribute).map(attribute => [attribute.name.getText(file), attribute.initializer?.getText(file) ?? "true"]));
    function visit(node) {
      if (ts.isJsxOpeningElement(node) || ts.isJsxSelfClosingElement(node)) {
        const component = node.tagName.getText(file);
        const props = properties(node);
        const layer = /(?:^|\.)(?:ConfirmDialog|EditorDialog|SettingsSubdialog|MenuContent|MenuSubContent|Popup|ResourceReader)$/u.test(component) || /"(?:alertdialog|dialog)"/u.test(props.role ?? "");
        const selector = /(?:^|\.)(?:Select|ModelSelect|Selector)$/u.test(component);
        const native = ["select", "textarea", "audio", "video", "input"].includes(component);
        if (layer || selector || native) {
          let parent = node.parent;
          while (parent && !ts.isFunctionDeclaration(parent) && !ts.isArrowFunction(parent) && !ts.isFunctionExpression(parent)) parent = parent.parent;
          const owner = parent?.name?.getText(file) ?? (parent?.parent && ts.isVariableDeclaration(parent.parent) ? parent.parent.name.getText(file) : undefined);
          const item = { path: relative, line: file.getLineAndCharacterOfPosition(node.getStart(file)).line + 1, component, owner,
            props: Object.fromEntries(Object.entries(props).filter(([key]) => ["title", "label", "name", "role", "type", "tone", "open", "busy", "controls", "onConfirm", "onCancel"].includes(key) || key.startsWith("data-ui-")).map(([key, value]) => [key, value.length > 500 ? value.slice(0, 500) + "…" : value])),
            verification: "source-inventoried", definition: relative.includes("/primitives/") || relative.endsWith("/settings/subdialog.tsx") };
          if (layer) evidence.productionLayers.push(item);
          if (selector) evidence.productionSelectors.push(item);
          if (native) evidence.nativeControls.push(item);
        }
      }
      ts.forEachChild(node, visit);
    }
    visit(file);
  }
}
for (const list of [evidence.productionLayers, evidence.productionSelectors, evidence.nativeControls]) list.sort((a, b) => a.path.localeCompare(b.path) || a.line - b.line);

function anchor(source, expression) {
  const index = source.search(expression);
  return index < 0 ? null : source.slice(0, index).split("\n").length;
}

try {
  const context = await browser.newContext({ viewport: { width: 1440, height: 960 }, reducedMotion: "reduce" });
  await context.route("**/*", route => {
    if (/^(?:file:|data:|blob:)/u.test(route.request().url())) return route.continue();
    evidence.externalRequests.push(route.request().url());
    return route.abort();
  });
  const page = await context.newPage();
  page.on("pageerror", error => evidence.errors.push(error.message));
  for (const file of ["wanex-lunar-app.html", "wanex-lunar-system.html"]) {
    const path = resolve(designDirectory, file);
    const source = await readFile(path, "utf8");
    evidence.sources.push({ file, path, sha256: createHash("sha256").update(source).digest("hex"),
      keyframes: [...source.matchAll(/@keyframes\s+([\w-]+)/gu)].map(match => ({ name: match[1], line: source.slice(0, match.index).split("\n").length })),
      mediaQueries: [...source.matchAll(/@media\s*([^{}]+)/gu)].map(match => ({ query: match[1].trim(), line: source.slice(0, match.index).split("\n").length })),
    });
    const url = pathToFileURL(path);
    url.search = "quiet=1&motion=reduce&mode=light&conv=weather";
    await page.goto(url.href);
    await page.waitForFunction(() => !document.querySelector("[data-booting]"));
    if (file.endsWith("system.html")) {
      evidence.systemSections = await page.locator(".doc section[id]").evaluateAll(nodes => nodes.map(node => ({ id: node.id, title: node.querySelector("h2")?.textContent,
        headings: [...node.querySelectorAll("h3")].map(n => n.textContent),
        rules: [...node.querySelectorAll(".rule")].map(n => ({ title: n.querySelector("b")?.textContent, body: n.querySelector("p")?.textContent })),
      })));
      for (const section of evidence.systemSections) section.line = anchor(source, new RegExp(`id="${section.id}"`, "u"));
      continue;
    }
    const controls = node => [...node.querySelectorAll("button,input,textarea,select")].map(n => ({
      tag: n.tagName.toLowerCase(), id: n.id || undefined, type: n.getAttribute("type") || undefined,
      label: n.getAttribute("aria-label") || n.textContent?.trim() || undefined,
      action: n.dataset.action, menu: n.dataset.menu, dialog: n.dataset.dialog, disabled: n.hasAttribute("disabled"),
    }));
    evidence.menus = await page.locator('.menu[id^="m-"]').evaluateAll(controls => controls.map(node => ({ id: node.id, text: node.textContent.trim(), options: [...node.querySelectorAll("button,input")].map(n => ({ tag: n.tagName.toLowerCase(), label: n.getAttribute("aria-label") || n.textContent.trim(), action: n.dataset.action, preset: n.dataset.preset })) })));
    evidence.dialogs = await page.locator('dialog[id^="d-"]').evaluateAll(nodes => nodes.map(node => ({ id: node.id, title: node.querySelector("h2")?.textContent || node.getAttribute("aria-label"), fields: [...node.querySelectorAll("input,textarea,select")].map(n => ({ id: n.id, type: n.type, label: n.getAttribute("aria-label") })), actions: [...node.querySelectorAll("button")].map(n => ({ label: n.getAttribute("aria-label") || n.textContent.trim(), id: n.id, disabled: n.disabled })) })));
    for (const item of [...evidence.menus, ...evidence.dialogs]) {
      item.line = anchor(source, new RegExp(`id="${item.id}"`, "u"));
      item.verification = "inventoried";
    }
    evidence.conversations = await page.locator(".sidebar .conv[data-conv]").evaluateAll(nodes => [...new Map(nodes.map(node => [node.dataset.conv, { id: node.dataset.conv, title: node.querySelector(".title")?.textContent.trim() }])).values()]);
    assert(evidence.conversations.length > 0, "Reference conversation navigation is populated");
    const sections = await page.locator("#settings-nav [data-section]").evaluateAll(nodes => nodes.map(node => ({ id: node.dataset.section, title: node.textContent.trim() })));
    for (const section of sections) {
      url.search = `quiet=1&motion=reduce&mode=light&view=settings&section=${section.id}`;
      await page.goto(url.href);
      await page.waitForFunction(() => !document.querySelector("[data-booting]"));
      evidence.settings.push({ ...section,
        line: anchor(source, new RegExp(`^    ${section.id}:`, "mu")),
        text: await page.locator("#settings-page").innerText(),
        controls: await page.locator("#settings-page").evaluate(controls),
        verification: "inventoried",
      });
    }
  }
  assert.equal(new Set(evidence.settings.map(item => item.id)).size, 11);
  assert.equal(new Set(evidence.menus.map(item => item.id)).size, 15);
  assert.equal(new Set(evidence.dialogs.map(item => item.id)).size, 8);
  assert.equal(evidence.errors.length, 0, "Reference execution errors");
  assert.equal(evidence.externalRequests.length, 0, "Unexpected external requests");
} finally {
  await writeFile(join(output, "design-inventory.json"), JSON.stringify(evidence, null, 2) + "\n");
  await browser.close();
}
console.log(JSON.stringify({ settings: evidence.settings.length, menus: evidence.menus.length, dialogs: evidence.dialogs.length, systemSections: evidence.systemSections.length, conversations: evidence.conversations.length, productionLayers: evidence.productionLayers.length, productionSelectors: evidence.productionSelectors.length, nativeControls: evidence.nativeControls.length, errors: evidence.errors, externalRequests: evidence.externalRequests.length }));
