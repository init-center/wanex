// @vitest-environment happy-dom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vite-plus/test";
import { AppLanguageProvider } from "../src/i18n/provider.js";
import { ConversationRichText } from "../src/ui/conversation/content.js";
import { canPreviewDiagram } from "../src/ui/conversation/markdown-diagram.js";
import { renderDiagram } from "../src/client/diagram-entry.js";

let root: Root, host: HTMLDivElement;
beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  host = document.createElement("div"); document.body.append(host); root = createRoot(host);
});
afterEach(async () => { await act(async () => root.unmount()); host.remove(); vi.restoreAllMocks(); vi.unstubAllGlobals(); });
async function render(source: string, locale: "en" | "zh-CN" = "en") {
  await act(async () => root.render(<AppLanguageProvider locale={locale}><ConversationRichText source={source} /></AppLanguageProvider>));
}
async function waitForDom(check: () => void) {
  await vi.waitFor(async () => {
    await act(async () => { await new Promise((resolve) => setTimeout(resolve, 10)); });
    check();
  }, { timeout: 3000 });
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
  await waitForDom(() => {
    expect(host.querySelector('pre code .hljs-keyword')).not.toBeNull();
  });
});

it("renders real MathML and rejects trusted-command escapes", async () => {
  await render('Energy $E=mc^2$.\n\n$$\n\\frac{a}{b}+\\sqrt{x}\n$$\n\n$\\includegraphics{https://external.invalid/secret}$');
  await waitForDom(() => {
    expect(host.querySelectorAll('math')).toHaveLength(3);
  });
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

it("styles only a completed task label, preserving independent nested and loose tasks", async () => {
  await render("- [x] Parent **done**\n  - [ ] Child still open\n\n- [ ] Loose task\n\n  More detail");
  const completed = host.querySelector('span[data-done="true"]')!;
  expect(completed.textContent).toContain("Parent done");
  expect(completed.textContent).not.toContain("Child");
  expect(completed.querySelector("strong")?.textContent).toBe("done");
  expect(host.querySelectorAll('li[data-task="pending"]')).toHaveLength(2);
  expect(host.querySelectorAll('input[type="checkbox"][disabled]')).toHaveLength(3);
  expect(host.textContent).toContain("More detail");
});

it("keeps live text cohorts, selection and code controls through append and completion", async () => {
  const source = '```typescript\nconst answer = 42;\n```\n\n已有文字👨‍👩‍👧‍👦';
  const draw = async (text: string, streaming: boolean) => act(async () => root.render(<AppLanguageProvider locale="en"><ConversationRichText source={text} streaming={streaming}/></AppLanguageProvider>));
  await draw(source, true);
  const first = host.querySelector('[data-ui-stream-chunk]')!;
  const text = first.firstChild!;
  const range = document.createRange(); range.setStart(text, 0); range.setEnd(text, 4);
  const selection = window.getSelection()!; selection.removeAllRanges(); selection.addRange(range);
  const wrap = host.querySelector<HTMLButtonElement>('[data-ui-code-wrap]')!;
  await act(async () => wrap.click());
  await draw(source + '继续输出', true);
  expect(host.querySelector('[data-ui-stream-chunk]')).toBe(first);
  expect(first.firstChild).toBe(text);
  expect(selection.anchorNode).toBe(text);
  expect(host.querySelector('[data-ui-code-wrap]')).toBe(wrap);
  expect(wrap.getAttribute('aria-pressed')).toBe('true');
  expect(host.querySelectorAll('[data-ui-stream-caret]')).toHaveLength(1);
  expect(host.querySelector('pre [data-ui-stream-chunk]')).toBeNull();
  await draw(source + '继续输出', false);
  expect(host.querySelector('[data-ui-stream-chunk]')).toBe(first);
  expect(host.querySelector('[data-ui-stream-caret]')).toBeNull();
  expect(host.querySelector('[data-ui-streaming]')).toBeNull();
  expect(host.querySelector('pre code')?.textContent).toBe('const answer = 42;\n');
});

it("bounds streaming decorations without splitting graphemes or decorating math and literal code", async () => {
  const grapheme = '👨‍👩‍👧‍👦';
  const source = `中文${grapheme}`.repeat(2000);
  await act(async () => root.render(<AppLanguageProvider locale="en"><ConversationRichText source={source} streaming/></AppLanguageProvider>));
  expect(host.textContent).toBe(source);
  const chunks = [...host.querySelectorAll('[data-ui-stream-chunk]')];
  expect(chunks.length).toBeLessThan(200);
  for (const chunk of chunks) expect(chunk.textContent?.replaceAll(grapheme, '')).not.toMatch(/[\u200d\ud800-\udfff]/u);
  await act(async () => root.render(<AppLanguageProvider locale="en"><ConversationRichText source={'Text `inline`\n\n$$x^2$$'} streaming/></AppLanguageProvider>));
  expect(host.querySelector('math [data-ui-stream-chunk]')).toBeNull();
  expect(host.querySelector('code [data-ui-stream-chunk]')).toBeNull();
  expect(host.querySelector('[data-ui-stream-caret]')).toBeNull();
});

it("allows valid Mermaid syntax with <br/>, arrows, generics and stereotypes while blocking HTML/resource injection", () => {
  expect(canPreviewDiagram("flowchart LR\n  A[Line 1<br/>Line 2] <--> B[List<string>]\n  B <-- C")).toBe(true);
  expect(canPreviewDiagram("classDiagram\n  class Service {\n    <<interface>>\n    +run() bool\n  }")).toBe(true);
  expect(canPreviewDiagram("flowchart TD\n  A --> B\n  <script>alert(1)</script>")).toBe(false);
  expect(canPreviewDiagram("flowchart TD\n  A[<img src=x onerror=alert(1)>]")).toBe(false);
  expect(canPreviewDiagram("flowchart TD\n  A[<foreignObject></foreignObject>]")).toBe(false);
  expect(canPreviewDiagram("%%{init: {'theme':'dark'}}%%\nflowchart TD\n  A --> B")).toBe(false);
  expect(canPreviewDiagram("flowchart TD\n  click A \"https://evil.example\"")).toBe(false);
});

it("highlights expanded languages including go, yaml, toml, diff and dockerfile", async () => {
  await render([
    "```go\nfunc main() { return }\n```",
    "```yaml\nname: wanex\nenabled: true\n```",
    "```toml\n[package]\nname = \"wanex\"\n```",
    "```diff\n-old\n+new\n```",
    "```dockerfile\nFROM node:24\nRUN echo hi\n```",
  ].join("\n\n"));
  await waitForDom(() => {
    const codes = [...host.querySelectorAll("pre code")];
    expect(codes).toHaveLength(5);
    for (const block of codes) {
      expect(block.querySelector("[class^='hljs-']")).not.toBeNull();
    }
  });
});

it("caches rendered Mermaid SVGs and hydrates immediately on remount without spawning a second iframe", async () => {
  vi.useFakeTimers();
  vi.stubGlobal("IntersectionObserver", undefined);
  vi.spyOn(window, "getComputedStyle").mockReturnValue({
    colorScheme: "light",
    backgroundColor: "rgb(255, 255, 255)",
    color: "rgb(20, 20, 19)",
    borderTopColor: "rgb(180, 180, 180)",
    outlineColor: "rgb(56, 107, 255)",
    fontFamily: "Inter, sans-serif",
    fontSize: "14px",
    borderRadius: "8px",
  } as unknown as CSSStyleDeclaration);
  try {
    const createdUrls: string[] = [];
    const createUrl = vi.spyOn(URL, "createObjectURL").mockImplementation(() => {
      const url = `blob:mermaid-${createdUrls.length + 1}`;
      createdUrls.push(url);
      return url;
    });
    vi.spyOn(URL, "revokeObjectURL").mockImplementation(() => {});
    const source = "```mermaid\nflowchart LR\n  CacheStart --> CacheEnd\n```";

    await render(source);
    await act(async () => { vi.advanceTimersByTime(300); });
    const frame = host.querySelector("iframe") as HTMLIFrameElement;
    expect(frame).not.toBeNull();
    let renderId = "";
    const fakeWin = {
      postMessage: vi.fn((msg: { readonly kind?: string; readonly id?: string }) => {
        if (msg.kind === "wanex.diagram.render" && msg.id) renderId = msg.id;
      }),
    };
    Object.defineProperty(frame, "contentWindow", { value: fakeWin, configurable: true });
    await act(async () => {
      window.dispatchEvent(new MessageEvent("message", { source: fakeWin as unknown as Window, origin: "null", data: { kind: "wanex.diagram.ready" } }));
    });
    expect(renderId).not.toBe("");
    await act(async () => {
      window.dispatchEvent(new MessageEvent("message", { source: fakeWin as unknown as Window, origin: "null", data: { kind: "wanex.diagram.result", id: renderId, svg: "<svg viewBox=\"0 0 100 60\"></svg>" } }));
    });
    expect(host.querySelector('[data-ui-diagram-preview] img')?.getAttribute("src")).toBe("blob:mermaid-1");

    // Unmount and remount: hydrates immediately from cache with ZERO iframe created and ZERO 250ms wait!
    await act(async () => root.render(<div />));
    await render(source);
    expect(host.querySelector("iframe")).toBeNull();
    expect(host.querySelector('[data-ui-diagram-preview] img')?.getAttribute("src")).toBe("blob:mermaid-2");
    expect(createUrl).toHaveBeenCalledTimes(2);
  } finally {
    vi.useRealTimers();
  }
});

it("renders Mermaid diagrams synchronously via pele into themed standalone SVGs and blocks links/invalid syntax", () => {
  const lightTheme = {
    dark: false,
    node: "#f3f2ef",
    canvas: "#ffffff",
    text: "#141413",
    edge: "#6e6e69",
    highlight: "#e8eefc",
    font: "Inter, sans-serif",
    fontSize: 13,
    radius: 12,
  };
  const darkTheme = {
    dark: true,
    node: "#232322",
    canvas: "#171716",
    text: "#f4f4f1",
    edge: "#9b9b94",
    highlight: "#26334d",
    font: "Inter, sans-serif",
    fontSize: 13,
    radius: 12,
  };

  for (const [source, expectedClass] of [
    ["graph LR\n  Q[提问] --> R[思考] --> T[调用工具] --> A[回复]", "pele-flowchart"],
    ["sequenceDiagram\n  Alice->>Bob: Hello\n  Bob-->>Alice: Hi", "pele-sequence"],
    ["stateDiagram-v2\n  [*] --> Idle\n  Idle --> Running: start", "pele-state"],
    ["classDiagram\n  class Service {\n    <<interface>>\n    +run() bool\n  }", "pele-class"],
  ] as const) {
    const svg = renderDiagram(source, lightTheme);
    expect(svg.startsWith("<svg ")).toBe(true);
    expect(svg).toContain(expectedClass);
    expect(svg).toContain("--pele-surface:#f3f2ef;");
    expect(svg).toContain("--pele-bg:#ffffff;");
    expect(svg).toContain("--pele-fg:#141413;");
    expect(svg).toContain("--pele-radius:12px;");
    expect(svg).not.toMatch(/<script\b/i);
  }

  const darkSvg = renderDiagram("flowchart LR\n  A[Node] --> B[End]", darkTheme);
  expect(darkSvg).toContain("--pele-bg:#171716;");
  expect(darkSvg).toContain("--pele-surface:#232322;");
  expect(darkSvg).toContain("--pele-fg:#f4f4f1;");

  // Links are disabled even if raw click syntax reaches the renderer directly.
  const noLinksSvg = renderDiagram('flowchart LR\n  A[Safe] --> B[End]\n  click A "https://evil.example"', lightTheme);
  expect(noLinksSvg).not.toContain("https://evil.example");
  expect(noLinksSvg).not.toMatch(/<a\b/i);

  // Invalid Mermaid syntax throws cleanly so the sandbox iframe returns a failure result.
  expect(() => renderDiagram("graph LR\n  A[", lightTheme)).toThrow();
  // Oversized source is rejected before rendering.
  expect(() => renderDiagram("graph LR\n" + "A --> B\n".repeat(4000), lightTheme)).toThrow();
});
