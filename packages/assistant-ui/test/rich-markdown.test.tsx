// @vitest-environment happy-dom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vite-plus/test";
import { AppLanguageProvider } from "../src/i18n/provider.js";
import { ConversationRichText } from "../src/ui/conversation/content.js";

let root: Root, host: HTMLDivElement;
beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  host = document.createElement("div"); document.body.append(host); root = createRoot(host);
});
afterEach(async () => { await act(async () => root.unmount()); host.remove(); vi.restoreAllMocks(); vi.unstubAllGlobals(); });
async function render(source: string, locale: "en" | "zh-CN" = "en") {
  await act(async () => root.render(<AppLanguageProvider locale={locale}><ConversationRichText source={source} /></AppLanguageProvider>));
}

it("renders GFM tables and nested read-only tasks without activating raw HTML or remote images", async () => {
  await render('| Name | Count |\n| :--- | ---: |\n| A | 12 |\n\n- [x] Ready\n- [ ] Pending\n  - [x] Child\n\n<img src=x onerror=alert(1)>\n\n![secret](https://external.invalid/image.png)');
  expect(host.querySelectorAll('table td')).toHaveLength(2);
  expect(host.querySelectorAll('input[type="checkbox"]')).toHaveLength(3);
  expect([...host.querySelectorAll<HTMLInputElement>('input[type="checkbox"]')].every(input => input.disabled)).toBe(true);
  expect(host.querySelector('img')).toBeNull();
  expect(host.querySelector('[onerror]')).toBeNull();
});

it("keeps code controls and exact source across streaming updates and language changes", async () => {
  const source = '```typescript\nconst answer = 42;\n```';
  await render(source);
  const wrap = host.querySelector<HTMLButtonElement>('[data-ui-code-wrap]')!;
  await act(async () => wrap.click());
  expect(wrap.getAttribute('aria-pressed')).toBe('true');
  await render(source + '\n\nMore output', 'zh-CN');
  expect(host.querySelector('[data-ui-code-wrap]')).toBe(wrap);
  expect(wrap.getAttribute('aria-pressed')).toBe('true');
  expect(host.querySelector('pre code')?.textContent).toBe('const answer = 42;\n');
  expect(host.querySelector('pre code .hljs-keyword')).not.toBeNull();
});

it("renders real MathML and rejects trusted-command escapes", async () => {
  await render('Energy $E=mc^2$.\n\n$$\n\\frac{a}{b}+\\sqrt{x}\n$$\n\n$\\includegraphics{https://external.invalid/secret}$');
  expect(host.querySelectorAll('math')).toHaveLength(3);
  expect(host.querySelector('mfrac')).not.toBeNull();
  expect(host.querySelector('msqrt')).not.toBeNull();
  expect(host.querySelector('img')).toBeNull();
  expect(host.querySelector('[href]')).toBeNull();
});

it("preserves unfinished fences and over-limit diagrams as literal source", async () => {
  await render('Before\n\n```python\nprint("hello")');
  expect(host.querySelector('pre code')?.textContent).toBe('print("hello")\n');
  const graph = 'flowchart LR\n' + 'A --> B\n'.repeat(4000);
  await render('```mermaid\n' + graph + '```');
  expect(host.querySelector('pre code')?.textContent).toBe(graph);
  expect(host.querySelector('[data-ui-diagram-preview]')).toBeNull();
});
