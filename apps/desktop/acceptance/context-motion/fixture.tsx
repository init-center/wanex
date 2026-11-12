import { useEffect, useMemo, useRef, useState } from "react";
import type { ContextCompactionResult } from "@wanex/assistant";
import type { Client } from "../../../../packages/assistant-ui/src/client/contracts.js";
import type { Snapshot } from "../../../../packages/assistant-ui/src/application/model.js";
import { createRoot } from "react-dom/client";
import { AppLanguageProvider } from "../../../../packages/assistant-ui/src/i18n/provider.js";
import { PortalContainerProvider } from "../../../../packages/assistant-ui/src/ui/primitives/portal.js";
import { ConversationStatistics } from "../../../../packages/assistant-ui/src/ui/conversation/statistics.js";
import shell from "../../../../packages/assistant-ui/src/ui/shell/styles.module.css";
import composer from "../../../../packages/assistant-ui/src/ui/composer/styles.module.css";
import "../../../../packages/assistant-ui/src/assets/styles.css";
import "./fixture.css";

function Fixture() {
  const [container, setContainer] = useState<HTMLDivElement | null>(null);
  const [input, setInput] = useState(604100);
  const [capacity, setCapacity] = useState(1000000);
  const [session, setSession] = useState("a");
  const [updates, setUpdates] = useState(0);
  const [busy, setBusy] = useState(false);
  const [starts, setStarts] = useState(0);
  const [refreshes, setRefreshes] = useState(0);
  const state = useRef<ContextCompactionResult["state"]>("idle");
  const readFailure = useRef(false);
  const client = useMemo<Client>(() => ({
    readSnapshot: async () => ({} as Snapshot),
    dispatchAction: async action => {
      if (action.type === "refresh-conversation") { setRefreshes(value => value + 1); return { ok: true, action: action.type, snapshot: {} as Snapshot }; }
      if (action.type === "read-context-compaction" && readFailure.current) { readFailure.current = false; throw new Error("Controlled read failure"); }
      if (action.type === "compact-context") { state.current = "running"; setStarts(value => value + 1); }
      if (action.type !== "read-context-compaction" && action.type !== "compact-context") throw new Error("Unexpected fixture action");
      const result: ContextCompactionResult = { kind: "assistant.context-compaction", sessionId: action.input.sessionId,
        state: state.current, canCompact: state.current === "idle" || state.current === "failed", sourceDigest: "a".repeat(64),
        ...(state.current === "idle" ? {} : { operationId: "fixture-manual-job" }),
        ...(state.current === "succeeded" ? { reason: "no_compactable_turns" } : {}) };
      return { ok: true, action: action.type, snapshot: {} as Snapshot, output: { kind: "web.context-compaction", result } };
    },
  }), []);
  const params = new URLSearchParams(location.search);
  const locale = params.get("locale") === "zh-CN" ? "zh-CN" : "en";
  const apply = (event: string) => {
    if (event === "reduce") setInput(76700);
    if (event === "grow") setInput(704100);
    if (event === "reset") { setInput(604100); setCapacity(1000000); }
    if (event === "capacity") setCapacity(2000000);
    if (event === "session") { setSession((value) => value === "a" ? "b" : "a"); setInput(76700); }
    if (event === "complete") state.current = "succeeded";
    if (event === "fail") state.current = "failed";
    if (event === "eligible") state.current = "idle";
    if (event === "busy") setBusy(true);
    if (event === "idle") setBusy(false);
    if (event === "read-failure") readFailure.current = true;
    setUpdates((value) => value + 1);
  };
  useEffect(() => {
    const listener = (event: Event) => apply((event as CustomEvent<string>).detail);
    window.addEventListener("fixture-context", listener);
    return () => window.removeEventListener("fixture-context", listener);
  }, []);
  return <AppLanguageProvider locale={locale}>
    <div ref={setContainer} className={shell.shell} data-ui-assistant-shell data-theme={params.get("theme") ?? "light"}>
      <PortalContainerProvider value={container}>
        <main className="context-motion-fixture" data-updates={updates} data-manual-starts={starts} data-manual-refreshes={refreshes}>
          <h1>{locale === "zh-CN" ? "上下文变化" : "Context updates"}</h1>
          <div className="context-fixture-actions">
            {["reduce", "grow", "reset", "capacity", "session"].map((value) =>
              <button key={value} onClick={() => apply(value)}>{value}</button>)}
          </div>
          <div className="context-fixture-composer">
            <div className={composer["composer-surface"]}>
              <textarea aria-label="Draft" defaultValue="Keep this draft while the context changes." />
            </div>
            <ConversationStatistics key={session} client={client} sessionId={session} busy={busy} onSnapshot={() => setInput(76700)} statistics={{
              scope: "session", turns: 8, steps: 12, providerInvocations: 12, reportedInvocations: 12,
              inputTokens: 920000, outputTokens: 16000, totalTokens: 936000,
              contextUsage: {
                inputTokens: input, contextWindowTokens: capacity,
                systemPromptTokens: 32900, toolDefinitionTokens: 21300,
                conversationTokens: input - 54200,
              },
            }} />
          </div>
        </main>
      </PortalContainerProvider>
    </div>
  </AppLanguageProvider>;
}
createRoot(document.getElementById("root")!).render(<Fixture />);
