import "../../src/assets/styles.css";
import { createRoot } from "react-dom/client";
import { AppLanguageProvider } from "../../src/i18n/provider.js";
import { ConversationRichText } from "../../src/ui/conversation/content.js";
import { classes } from "../../src/ui/classes.js";
import { ResourceImagePreview } from "../../src/ui/resources/preview.js";
import type { Client } from "../../src/client/contracts.js";

declare const PROOF_IMAGE_SHA: string;
declare const PROOF_IMAGE_SIZE: number;
const imageRequests: unknown[] = [];
const imageClient: Client = {
  async readSnapshot() { throw new Error("No snapshot read in resource fixture"); },
  async dispatchAction() { throw new Error("No action in resource fixture"); },
  async prepareResourceDelivery(request) {
    imageRequests.push({ method: "prepare", request });
    return { kind: "web.resource-delivery", url: "/fixture-image.png", resourceId: "image", sha256: PROOF_IMAGE_SHA,
      resourceKind: "image", mediaType: "image/png", sizeBytes: PROOF_IMAGE_SIZE, purpose: "preview", sessionId: "session", expiresAt: Date.now() + 60000 };
  },
  async releaseResourceDelivery() { imageRequests.push({ method: "release" }); },
};

const query = new URLSearchParams(location.search);
let locale: "en" | "zh-CN" = query.get("lang") === "zh-CN" ? "zh-CN" : "en";
const theme = query.get("theme") === "dark" ? "dark" : "light";
let source = [
  "## Markdown · 富文本阅读", "正文与 **重点**、`inline code`。Read naturally in either language.",
  "```typescript\nconst answer = 42;\nconsole.log(answer);\n```",
  "| 项目 / Item | 状态 / Status |\n| :--- | ---: |\n| 表格 Tables | 12 |\n| 混合中文与 English | 34 |",
  "- [x] 需求确认 / Reviewed\n- [ ] 实现 / Implementation\n  - [x] 保留草稿 / Keep drafts",
  "行内公式 $E=mc^2$。\n\n$$\n\\frac{a}{b}+\\sqrt{x}\n$$",
  "> 引用保持轻量。\n> Nested content stays readable.",
  "```mermaid\nflowchart LR\nA[开始 Start] --> B{检查 Review}\nB --> C[完成 Done]\n```",
].join("\n\n");
const root = createRoot(document.getElementById("root")!);
const render = () => root.render(<AppLanguageProvider locale={locale}><main data-ui-assistant-shell data-theme={theme} className={classes("shell")}>
  <section className={classes("timeline")}><div className={classes("timeline-content")}><article className={classes("message-body")}><ConversationRichText source={source} /><ResourceImagePreview client={imageClient} resourceId="image" sha256={PROOF_IMAGE_SHA} sessionId="session" label="Original image / 原图" /></article></div></section>
</main></AppLanguageProvider>);
render();
Object.assign(window, { richProof: {
  append() { source += "\n\n新增文本 / Streamed text"; render(); },
  language() { locale = locale === "en" ? "zh-CN" : "en"; render(); },
  dispose() { root.unmount(); },
  imageRequests,
} });
