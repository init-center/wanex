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
import "../../../../packages/assistant-ui/src/assets/styles.css";

const long = "directory_and_file_name_".repeat(100);
const cases: Record<string, string> = {
  prose: "Before the example.\n\n```python\nprint('hello')\n```\n\nAfter the example.",
  code: `Before a long line.\n\n\`\`\`text\n${long}\n\`\`\`\n\nAfter a long line.`,
  indented: `    Directory entries and captured operation output: ${long}\n\n    \`\`\`python\n    print('hello')`,
  outer: `\`\`\`\`text\n${long}\n\`\`\`python\nprint('hello')\n\`\`\`\n\`\`\`\``,
  user: `\`\`\`text\n${long}\n\`\`\``,
  stream: `A streamed answer.\n\n\`\`\`text\n${long}`,
};
const copied: string[] = [];
Object.defineProperty(navigator, "clipboard", { value: { writeText: async (text: string) => { copied.push(text); } } });
const client: Client = {
  readSnapshot: async () => { throw new Error("unexpected snapshot read"); },
  dispatchAction: async () => { throw new Error("unexpected action"); },
};

function Fixture() {
  const [name, setName] = useState("prose"), [sequence, setSequence] = useState(1), [session, setSession] = useState(1);
  const source = cases[name]! + (sequence > 1 ? `\n${Array.from({ length: sequence - 1 }, (_, i) => `appended output ${i}`).join("\n")}` : "");
  const sessionId = `width-${session}`;
  const row = (id: string, text: string, role: "user" | "assistant" = "user"): ConversationHistoryRow => ({ id, kind: "message", role, status: "completed", createdAt: 1000, updatedAt: 2000, parts: [{ key: id, type: "text", text, outputPhase: "final_answer" }], capabilityRequests: [] });
  const rows = Array.from({ length: 18 }, (_, i) => row(`earlier-${i}`, `Earlier question ${i}`));
  rows.push(row("question", name === "user" ? source : "Inspect this operation output."));
  if (name !== "stream") rows.push({ ...row("answer", name === "user" ? "The original user code remains intact." : source, "assistant"), process: { key: "process", state: "succeeded", createdAt: 1000, finishedAt: 2000 } });
  const conversation = { ...idleConversation(sessionId), state: name === "stream" ? "running" : "succeeded", historyRows: rows,
    ...(name !== "stream" ? {} : { operationId: "stream-operation", transientAssistant: stream(source, "text", sequence) }) };
  const snapshot = { conversation } as Snapshot;
  Object.assign(window, {
    copied, currentSource: source,
    selectCase: (value: string) => flushSync(() => { setName(value); setSequence(1); setSession(n => n + 1); }),
    append: () => flushSync(() => setSequence(n => n + 1)),
  });
  return <div className={shellStyles["shell"]} data-ui-assistant-shell data-theme={new URLSearchParams(location.search).get("theme") ?? "light"}>
    <header className={navigationStyles["topbar"]} data-fixture-header>Conversation</header>
    <main className={shellStyles["main"]}><ConversationTimeline snapshot={snapshot} client={client} dispatch={async () => true} onSnapshot={() => {}} onError={message => { throw new Error(message); }} />
      <footer className={composerStyles["composer-dock"]} data-fixture-composer><div className={composerStyles["composer-surface"]}>Message</div></footer>
    </main>
  </div>;
}
createRoot(document.getElementById("root")!).render(<Fixture />);
