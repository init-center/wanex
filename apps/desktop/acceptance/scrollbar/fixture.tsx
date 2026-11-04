import shellStyles from "../../../../packages/assistant-ui/src/ui/shell/styles.module.css";
import conversationStyles from "../../../../packages/assistant-ui/src/ui/conversation/styles.module.css";
import activityStyles from "../../../../packages/assistant-ui/src/ui/conversation/activity.module.css";
import { useState } from "react";
import { createRoot } from "react-dom/client";
import { flushSync } from "react-dom";
import { ConversationScrollArea } from "../../../../packages/assistant-ui/src/ui/primitives/scroll-area.js";
import { useConversationScrollOwnership } from "../../../../packages/assistant-ui/src/ui/conversation/scroll.js";
import "../../../../packages/assistant-ui/src/assets/styles.css";
import "./fixture.css";

function NativeFixture() {
  const lines = Array.from({ length: 40 }, (_, i) => `Line ${i}: a native scroll container.`);
  return <main className="native-scrollbar-fixture">
    <h1>Native scroll surfaces</h1>
    <section data-native-list tabIndex={0} aria-label="Scrollable list">
      {lines.map(line => <p key={line}>{line}</p>)}
    </section>
    <textarea data-native-textarea aria-label="Long text" defaultValue={lines.join("\n")} />
    <pre data-native-code tabIndex={0} aria-label="Scrollable code">{lines.map(line => line.repeat(4)).join("\n")}</pre>
  </main>;
}

function Fixture() {
  const [lines, setLines] = useState(40);
  const [session, setSession] = useState("first");
  const owner = useConversationScrollOwnership({ sessionKey: session, canonicalRevision: String(lines), transientRevision: String(lines) });
  Object.assign(window, {
    append: () => flushSync(() => setLines(n => n + 1)),
    short: () => flushSync(() => setLines(0)),
    next: () => flushSync(() => { setLines(40); setSession(s => s + "next"); }),
  });
  return <div data-ui-assistant-shell data-theme={new URLSearchParams(location.search).get("theme") ?? "light"}
    className={shellStyles["shell"]}><main className={shellStyles["main"]}>
    <ConversationScrollArea ref={owner.viewportRef} className={conversationStyles["timeline"]} onScroll={owner.handleScroll}
      data-ui-conversation-timeline aria-label="Conversation messages">
      <div ref={owner.contentRef} className={conversationStyles["timeline-content"]}>
        {Array.from({ length: lines }, (_, i) => <p key={i}>Message {i}: a streamed reply remains readable while more content arrives.</p>)}
        {lines > 0 ? <div data-nested className={activityStyles["activity-reasoning-content"]}>
          {Array.from({ length: 30 }, (_, i) => <p key={i}>Nested reasoning line {i}</p>)}
        </div> : <p>Short reply</p>}
      </div>
    </ConversationScrollArea>
    <footer><span>Composer</span>{owner.showJumpToLatest ? <button data-jump onClick={owner.jumpToLatest}>Jump to latest</button> : null}</footer>
  </main></div>;
}

const query = new URLSearchParams(location.search);
createRoot(document.getElementById("root")!).render(query.has("native") ?
  <div data-ui-assistant-shell data-theme={query.get("theme") ?? "light"} className={shellStyles.shell}>
    <NativeFixture />
  </div> : <Fixture />);
