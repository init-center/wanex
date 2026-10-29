import shellStyles from "../../../../packages/assistant-ui/src/ui/shell/styles.module.css";
import conversationStyles from "../../../../packages/assistant-ui/src/ui/conversation/styles.module.css";
import { useState } from "react";
import { createRoot } from "react-dom/client";
import { flushSync } from "react-dom";
import type { ConversationActivityMessage, OperationDetailReadModel } from "@wanex/assistant";
import type { Client } from "../../../../packages/assistant-ui/src/client/contracts.js";
import type { Snapshot } from "../../../../packages/assistant-ui/src/application/model.js";
import { ToolActivity, type ConversationToolPart } from "../../../../packages/assistant-ui/src/ui/conversation/tool-activity.js";
import { OperationDetailContext } from "../../../../packages/assistant-ui/src/ui/conversation/operation-details.js";
import { ConversationScrollArea } from "../../../../packages/assistant-ui/src/ui/primitives/scroll-area.js";
import { useConversationScrollOwnership } from "../../../../packages/assistant-ui/src/ui/conversation/scroll.js";
import { AppLanguageProvider } from "../../../../packages/assistant-ui/src/i18n/provider.js";
import "../../../../packages/assistant-ui/src/assets/styles.css";

const evidence = { reads: [] as string[], prepares: 0, releases: 0, copies: [] as string[], revoked: false };
const captured = "```\n<script>inert captured text</script>\n<img src=x onerror=alert(1)>\n```";
const summaries: ConversationActivityMessage[] = ["read_file", "list_directory", "run_command", "applied_changes", "read_image", "check_capability", "list_folders", "apply_changes", "run_command", "run_command", "apply_changes"].map(code => ({ code } as ConversationActivityMessage));
const tools: ConversationToolPart[] = [
  ["read", "Read file", "notes/README.md"], ["list", "Listed directory", "src"],
  ["execute", "Ran command", "tail -25 output.log"], ["edit", "Applied text changes", "composer.tsx"],
  ["analyze", "Viewed image", "screenshot.png"], ["tool", "Custom operation", ""],
  ["list", "List conversation folders", ""], ["edit", "Apply text changes", "hello.md"],
  ["execute", "Run command", "sh -c \"write description\""], ["execute", "Run command", "python3 write.py"],
  ["edit", "Apply text changes", "描述.md"],
].map(([action, summary, target], i) => ({ key: `step-${i}`, type: "tool", name: `fixture-${action}`, state: i >= 7 ? "failed" : "succeeded", detailRef: String(i), presentation: { summary: summary!, ...(action === "tool" ? {} : { action: action as "read" }), targets: target ? [target] : [], details: [{ label: "Outcome", value: i >= 7 ? "Failed" : "Completed" }] },
  ...(i === 5 ? {} : { activityMessages: { summary: summaries[i]!, ...(target ? { targets: [target] } : {}), detailBody: "operation" as const, details: [] } }) }));
const blocks: OperationDetailReadModel["blocks"][] = [
  [{ type: "text", title: "Returned file content", text: captured, truncated: false }],
  [{ type: "list", title: "Directory entries", entries: [{ name: "ui", kind: "directory" }, { name: "composer.tsx", kind: "file" }], truncated: false }],
  [{ type: "command", command: "tail -25 output.log", cwd: ".", output: Array.from({ length: 70 }, (_, i) => `Captured output line ${i}`).join("\n"), exitCode: 0, durationMs: 3300, truncated: false }],
  [{ type: "changes", change: { status: "applied", totalFileCount: 1, files: [{ path: "composer.tsx", kind: "update", before: { text: "const state = 'old';\n", truncated: false }, after: { text: "const state = 'new';\n", truncated: false } }] } }],
  [{ type: "image", resourceId: "fixture-image", sha256: "a".repeat(64), label: "Captured image" }],
  [],
  [{ type: "folders", entries: [], truncated: false }],
  [{ type: "notice", code: "target_directory_invalid" }],
  [{ type: "command", command: 'sh -c "write description"', cwd: ".", output: "", truncated: false }, { type: "notice", code: "program_not_allowed" }],
  [{ type: "command", command: "python3 write.py", cwd: ".", output: "PermissionError", stdout: "", stderr: "PermissionError", exitCode: 1, truncated: false }, { type: "notice", code: "command_failed" }],
  [{ type: "change_plan", totalFileCount: 1, files: [{ path: "描述.md", kind: "create", after: { text: "# 山间湖泊\n\n图中可见湖泊与远山。", truncated: false } }] }, { type: "notice", code: "directory_edit_required" }],
];
const client: Client = {
  readSnapshot: async () => { throw new Error("unexpected snapshot"); },
  dispatchAction: async action => {
    if (action.type !== "read-operation-detail") throw new Error("unexpected execution");
    evidence.reads.push(action.input.detailRef);
    if (evidence.revoked) throw new Error("revoked");
    return { ok: true, action: action.type, snapshot: {} as Snapshot, output: { kind: "web.operation-detail", result: { kind: "assistant.operation-detail", detailRef: action.input.detailRef, revision: "1", blocks: blocks[Number(action.input.detailRef)]! } } };
  },
  prepareResourceDelivery: async request => { evidence.prepares++; return { ...request, kind: "web.resource-delivery", url: "/image.png", resourceKind: "image", mediaType: "image/png", sizeBytes: 68, expiresAt: Date.now() + 60000 }; },
  releaseResourceDelivery: async () => { evidence.releases++; },
};
Object.defineProperty(navigator, "clipboard", { value: { writeText: async (text: string) => { evidence.copies.push(text); } } });

function Fixture() {
  const [accessKey, setAccess] = useState("initial"), [tail, setTail] = useState(0);
  const [locale, setLocale] = useState<"en" | "zh-CN">("en");
  const owner = useConversationScrollOwnership({ sessionKey: "fixture", canonicalRevision: String(tail), transientRevision: String(tail) });
  Object.assign(window, { evidence, captured, setLocale: (next: "en" | "zh-CN") => flushSync(() => setLocale(next)), append: () => flushSync(() => setTail(n => n + 1)), revoke: () => { evidence.revoked = true; flushSync(() => setAccess("revoked")); } });
  return <AppLanguageProvider locale={locale}><div lang={locale} data-ui-assistant-shell data-theme={new URLSearchParams(location.search).get("theme") ?? "light"} className={shellStyles["shell"]}>
    <main className={shellStyles["main"]}><ConversationScrollArea ref={owner.viewportRef} className={conversationStyles["timeline"]} onScroll={owner.handleScroll} data-ui-conversation-timeline aria-label="Conversation messages">
      <div ref={owner.contentRef} className={conversationStyles["timeline-content"]}>
        {Array.from({ length: 20 }, (_, i) => <p key={i}>Earlier message {i}</p>)}
        <OperationDetailContext.Provider value={{ client, sessionId: "fixture", accessKey }}><ToolActivity tools={tools.slice(0, 6)} />{tools.slice(6).map(tool => <ToolActivity key={tool.key} tools={[tool]} />)}</OperationDetailContext.Provider>
        {Array.from({ length: tail }, (_, i) => <p key={i}>New streamed output {i}</p>)}
      </div>
    </ConversationScrollArea><footer>Message<button data-jump data-detached={String(owner.showJumpToLatest)} onClick={owner.jumpToLatest}>Jump to latest</button></footer></main>
  </div></AppLanguageProvider>;
}
createRoot(document.getElementById("root")!).render(<Fixture />);
