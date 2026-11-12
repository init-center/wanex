import shellStyles from "../../../../packages/assistant-ui/src/ui/shell/styles.module.css";
import navigationStyles from "../../../../packages/assistant-ui/src/ui/navigation/styles.module.css";
import composerStyles from "../../../../packages/assistant-ui/src/ui/composer/styles.module.css";
import { useState } from "react";
import { createRoot } from "react-dom/client";
import { flushSync } from "react-dom";
import type { Snapshot, ConversationHistoryRow } from "../../../../packages/assistant-ui/src/application/model.js";
import type { Client } from "../../../../packages/assistant-ui/src/client/contracts.js";
import { idleConversation } from "../../../../packages/assistant-ui/src/application/conversation/projection.js";
import { stream } from "../../../../packages/assistant-ui/test/support/stream.js";
import { ConversationTimeline } from "../../../../packages/assistant-ui/src/ui/conversation/timeline.js";
import { AppLanguageProvider } from "../../../../packages/assistant-ui/src/i18n/provider.js";
import "../../../../packages/assistant-ui/src/assets/styles.css";

type Phase = "waiting" | "reasoning" | "tools" | "responding" | "succeeded" | "empty" | "failed" | "approval" | "cancelled";
const ledger = { detailReads: [] as string[] };
const client: Client = {
  readSnapshot: async () => { throw new Error("Unexpected snapshot read"); },
  dispatchAction: async action => {
    if (action.type !== "read-operation-detail") throw new Error("Unexpected execution");
    ledger.detailReads.push(action.input.detailRef);
    return { ok: true, action: action.type, snapshot: {} as Snapshot, output: { kind: "web.operation-detail", result: {
      kind: "assistant.operation-detail", detailRef: action.input.detailRef, revision: "1", blocks: [
        { type: "command", command: "wc -l README.md", cwd: ".", output: "42 README.md", stdout: "42 README.md", stderr: "", exitCode: 0, truncated: false },
      ],
    } } };
  },
};

function Fixture() {
  const [phase, setPhase] = useState<Phase>("waiting");
  const [sequence, setSequence] = useState(1);
  const [generation, setGeneration] = useState(0);
  const [long, setLong] = useState(false);
  const [markdown, setMarkdown] = useState(false);
  const [history, setHistory] = useState(false);
  const [locale, setLocale] = useState<"en" | "zh-CN">("zh-CN");
  const [createdAt, setCreatedAt] = useState(Date.now() - 2000);
  const sessionId = `live-process-${generation}`;
  const state = phase === "succeeded" || phase === "empty" ? "succeeded" : phase === "failed" ? "failed" : phase === "cancelled" ? "cancelled" : "running";
  const process = { key: "operation", state, createdAt, ...(state === "running" ? {} : { finishedAt: createdAt + 12000 }) };
  const thought = markdown ? '## 核对文件\n\n先读取 **原始内容**，再使用 `workspace_read_text` 核对。\n\n- 保留现有修改\n- 检查结果\n\n| 步骤 | 状态 |\n| --- | --- |\n| 读取 | 完成 |\n\n$E=mc^2$\n\n![private](https://external.invalid/image.png)\n\n<script>alert(1)</script>\n\n```typescript\nconst answer = 42;\n' + Array.from({ length: 20 }, (_, i) => `console.log("${i}: ${"long code ".repeat(12)}");`).join('\n') + (sequence > 1 ? '\nconsole.log(answer);\n```\n\n核对完成。' : '') : Array.from({ length: (long ? 24 : 2) + sequence - 1 }, (_, index) =>
    `检查 ${index + 1}：先读取 README.md，确认文档结构及实际内容，再根据读取结果回答。`).join("\n\n");
  const parts: ConversationHistoryRow["parts"][number][] = [];
  if (phase !== "waiting" && phase !== "reasoning") parts.push({ key: "reasoning", type: "reasoning", text: thought });
  if (!["waiting", "reasoning"].includes(phase)) {
    parts.push({ key: "commentary", type: "text", outputPhase: "commentary", text: "已找到 README.md，正在核对内容。" });
    parts.push({ key: "read", type: "tool", name: "workspace_read_text", state: "succeeded",
      presentation: { summary: "Read file", action: "read", targets: ["README.md"] },
      activityMessages: { summary: { code: "read_file" }, targets: ["README.md"], details: [] } });
    parts.push({ key: "command", type: "tool", name: "workspace_run_command", detailRef: "command-evidence",
      state: phase === "tools" ? "running" : phase === "approval" ? "waiting" : phase === "failed" ? "failed" : "succeeded",
      presentation: { summary: "Run command", action: "execute", targets: ["wc -l README.md"] },
      activityMessages: { summary: { code: "run_command" }, targets: ["wc -l README.md"], detailBody: "operation", details: [] } });
  }
  if (phase === "succeeded") parts.push({ key: "answer", type: "text", outputPhase: "final_answer", text: "README.md 共 42 行，介绍了项目用途、安装步骤和使用方式。" });
  const row = (id: string, text: string): ConversationHistoryRow => ({ id, kind: "message", role: "user", status: "completed", createdAt, updatedAt: createdAt, parts: [{ key: id, type: "text", text }], capabilityRequests: [] });
  const rows: ConversationHistoryRow[] = history ? Array.from({ length: 18 }, (_, i) => row(`previous-${i}`, `之前的问题 ${i + 1}：介绍文档的结构。`)) : [];
  rows.push(row("question", "读取一下 README.md 的内容，然后返回给我。"));
  const work: ConversationHistoryRow = { id: "work", kind: "message", role: "assistant", status: state === "running" ? "running" : "completed", createdAt, updatedAt: createdAt + sequence, process, parts, capabilityRequests: [] };
  rows.push(work);
  const conversation = { ...idleConversation(sessionId), state, operationId: "operation", historyRows: rows,
    operation: { ...process, updatedAt: createdAt + sequence, transcript: { rows: [{ ...work, key: work.id }], totalRows: 1, truncated: false } },
    ...(phase === "reasoning" ? { transientAssistant: stream(thought, "reasoning", sequence) } : phase === "responding" ? { transientAssistant: stream("文档已读取，正在整理项目说明。", "text", sequence) } : {}),
  };
  const snapshot = { conversation, plan: { proposal: { kind: "assistant.plan-proposal.missing" } }, workspaceFolders: { ok: true, value: { available: true, folders: [] } } } as Snapshot;
  Object.assign(window, {
    ledger,
    setPhase: (value: Phase) => flushSync(() => setPhase(value)),
    setLocale: (value: "en" | "zh-CN") => flushSync(() => setLocale(value)),
    append: () => flushSync(() => setSequence(n => n + 1)),
    reset: (options: { phase?: Phase; long?: boolean; history?: boolean; markdown?: boolean } = {}) => flushSync(() => {
      setGeneration(n => n + 1); setPhase(options.phase ?? "waiting"); setLong(options.long ?? false);
      setMarkdown(options.markdown ?? false);
      setHistory(options.history ?? false); setSequence(1); setCreatedAt(Date.now() - 2000); ledger.detailReads.length = 0;
    }),
  });
  return <AppLanguageProvider locale={locale}><div className={shellStyles["shell"]} lang={locale} data-ui-assistant-shell data-theme={new URLSearchParams(location.search).get("theme") ?? "light"}>
    <header className={navigationStyles["topbar"]}>Wanex</header>
    <main className={shellStyles["main"]}><ConversationTimeline key={sessionId} snapshot={snapshot} client={client} dispatch={async () => true} onSnapshot={() => {}} onError={message => { throw new Error(message); }} />
      <footer className={composerStyles["composer-dock"]}><div className={composerStyles["composer-surface"]}><textarea aria-label="Message" placeholder={locale === "zh-CN" ? "发送消息" : "Message"} /></div></footer>
    </main>
  </div></AppLanguageProvider>;
}
createRoot(document.getElementById("root")!).render(<Fixture />);
