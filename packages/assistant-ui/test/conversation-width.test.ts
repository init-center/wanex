// @vitest-environment happy-dom
import { expect, it } from "vitest";
import { STYLESHEET } from "../src/generated/stylesheet.js";
import { renderSafeConversationMarkdown } from "../src/ui/conversation/markdown.js";

it("isolates the centered column's intrinsic inline width without containing block-size growth", () => {
  const sheet = new CSSStyleSheet(); sheet.replaceSync(STYLESHEET);
  const rules = Array.from(sheet.cssRules).filter((rule): rule is CSSStyleRule => rule instanceof CSSStyleRule);
  // Happy DOM drops min() widths; locate the column by its remaining declarations.
  const column = rules.find(rule => /^[.][\w-]+$/.test(rule.selectorText) && rule.style.minHeight === "100%" && rule.style.margin.includes("auto"));
  expect(column).toBeDefined();
  expect(STYLESHEET).toContain(`${column?.selectorText}{width:min(100%,760px);`);
  expect(column?.style.getPropertyValue("contain")).toBe("inline-size");
  expect(column?.style.overflow).not.toBe("hidden");
  expect(column?.style.height).toBe("");
});

it("renders ordinary Markdown as prose and only actual fenced code as code", () => {
  const html = renderSafeConversationMarkdown("Before code.\n\n```python\nprint('hello')\n```\n\nAfter code.");
  expect(html).toContain("<p>Before code.</p>");
  expect(html).toContain("<p>After code.</p>");
  expect(html.match(/<pre>/g)).toHaveLength(1);
  expect(html).toContain("<code class=\"language-python\">print('hello')\n</code>");
});

it("preserves valid indentation and enclosing fences rather than guessing the author's intended format", () => {
  const indented = renderSafeConversationMarkdown("    Ordinary words, indented.\n    ```python\n    print('hello')");
  expect(indented).toContain("<pre><code>Ordinary words, indented.\n```python\nprint('hello')");
  const outer = renderSafeConversationMarkdown("````text\nProse inside a code fence.\n```python\nprint('hello')\n```\n````");
  expect(outer.match(/<pre>/g)).toHaveLength(1);
  expect(outer).toContain("```python");
  expect(renderSafeConversationMarkdown("<img src=x onerror=alert(1)>")).not.toContain("<img");
});
