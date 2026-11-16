// @vitest-environment happy-dom
import { expect, it } from "vite-plus/test";
import { STYLESHEET } from "../src/generated/stylesheet.js";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { ConversationRichText } from "../src/ui/conversation/markdown.js";

function renderMarkdown(source: string): HTMLDivElement {
  const root = document.createElement("div");
  root.innerHTML = renderToStaticMarkup(createElement(ConversationRichText, { source }));
  return root;
}

it("isolates the centered column's intrinsic inline width without containing block-size growth", () => {
  const sheet = new CSSStyleSheet(); sheet.replaceSync(STYLESHEET);
  const rules = Array.from(sheet.cssRules).filter((rule): rule is CSSStyleRule => rule instanceof CSSStyleRule);
  // Happy DOM drops min() widths; locate the column by its remaining declarations.
  const column = rules.find(rule => /^[.][\w-]+$/.test(rule.selectorText) && rule.style.minHeight === "100%" && rule.style.margin.includes("auto"));
  expect(column).toBeDefined();
  const declarations = STYLESHEET.slice(STYLESHEET.indexOf(`${column?.selectorText}{`) + column!.selectorText.length + 1).split("}")[0]!;
  expect(declarations.replace(/\s/g, "")).toContain("width:100%;max-width:var(--size-content)");
  expect(column?.style.getPropertyValue("contain")).toBe("inline-size");
  expect(column?.style.overflow).not.toBe("hidden");
  expect(column?.style.height).toBe("");
});

it("renders ordinary Markdown as prose and only actual fenced code as code", () => {
  const root = renderMarkdown("Before code.\n\n```python\nprint('hello')\n```\n\nAfter code.");
  expect([...root.querySelectorAll("p")].map(node => node.textContent)).toEqual(["Before code.", "After code."]);
  expect(root.querySelectorAll("pre")).toHaveLength(1);
  expect(root.querySelector("pre > code.language-python")?.textContent).toBe("print('hello')\n");
});

it("preserves valid indentation and enclosing fences rather than guessing the author's intended format", () => {
  const indented = renderMarkdown("    Ordinary words, indented.\n    ```python\n    print('hello')");
  expect(indented.querySelector("pre > code")?.textContent).toBe("Ordinary words, indented.\n```python\nprint('hello')\n");
  const outer = renderMarkdown("````text\nProse inside a code fence.\n```python\nprint('hello')\n```\n````");
  expect(outer.querySelectorAll("pre")).toHaveLength(1);
  expect(outer.querySelector("pre > code")?.textContent).toContain("```python");
  expect(renderMarkdown("<img src=x onerror=alert(1)>").querySelector("img")).toBeNull();
});
