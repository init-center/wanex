import { useState } from "react";
import { createRoot } from "react-dom/client";
import type { Snapshot } from "../../../../packages/assistant-ui/src/application/model.js";
import { AppLanguageProvider } from "../../../../packages/assistant-ui/src/i18n/provider.js";
import { ConversationStatistics } from "../../../../packages/assistant-ui/src/ui/conversation/statistics.js";
import { PortalContainerProvider } from "../../../../packages/assistant-ui/src/ui/primitives/portal.js";
import shell from "../../../../packages/assistant-ui/src/ui/shell/styles.module.css";
import composer from "../../../../packages/assistant-ui/src/ui/composer/styles.module.css";
import "../../../../packages/assistant-ui/src/assets/styles.css";
import "../conversation-accounting/fixture.css";

type Statistics = NonNullable<Snapshot["conversation"]["operation"]>["statistics"];
type Data = { snapshots: Record<string, { statistics: Statistics }> };
function Fixture({ data }: { data: Data }) {
  const params = new URLSearchParams(location.search);
  const [container, setContainer] = useState<HTMLDivElement | null>(null);
  const [value, setValue] = useState("initial");
  Object.assign(window, { selectSnapshot: (name: string) => setValue(name) });
  return <AppLanguageProvider locale={params.get("locale") === "zh-CN" ? "zh-CN" : "en"}>
    <div ref={setContainer} className={shell.shell} data-ui-assistant-shell data-theme={params.get("theme") ?? "light"}>
      <PortalContainerProvider value={container}><div className="accounting-layout"><main className={shell.main}>
        <footer className={composer["composer-dock"]}>
          <div className={composer["composer-surface"]}><textarea aria-label="Draft" defaultValue="Keep my draft" /></div>
          <ConversationStatistics statistics={data.snapshots[value]?.statistics} />
        </footer>
      </main></div></PortalContainerProvider>
    </div>
  </AppLanguageProvider>;
}
void fetch("/snapshots.json").then(response => response.json()).then(data => {
  createRoot(document.getElementById("root")!).render(<Fixture data={data as Data} />);
});
