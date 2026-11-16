import { SettingsHeading } from "./heading.js";
import { useEffect, useRef, useState } from "react";
import { isAssistantLibrary } from "@wanex/assistant/assistants";
import { isProjectResult } from "@wanex/assistant/projects";
import type { MemoryScope } from "@wanex/assistant/memories";
import type { Snapshot } from "../../application/model.js";
import { useAppTranslation } from "../../i18n/provider.js";
import { Select } from "../primitives/select.js";
import type { DispatchActionResult } from "../shared/action.js";
import type { SettingsNavigationGuard } from "./assistants.js";
import { MemoryPanel } from "./memory.js";
import styles from "./styles.module.css";
import memoryStyles from "./memory.module.css";
import buttons from "../primitives/styles.module.css";

type ScopeOption = { readonly scope: MemoryScope; readonly name: string };
/** One settings entry, retaining the existing explicit assistant/group/project scopes. */
export function MemoriesSection({ snapshot, dispatch, navigationGuard }: {
  readonly snapshot: Snapshot; readonly dispatch: DispatchActionResult; readonly navigationGuard: SettingsNavigationGuard;
}) {
  const { t } = useAppTranslation("memories");
  const [options, setOptions] = useState<readonly ScopeOption[]>([]);
  const [selected, setSelected] = useState<string>();
  const [failed, setFailed] = useState(false), [loading, setLoading] = useState(true), [revision, setRevision] = useState(0);
  const memoryGuard = useRef<SettingsNavigationGuard["current"]>(undefined);
  const dispatchRef = useRef(dispatch); dispatchRef.current = dispatch;
  const groups = useRef(snapshot.team.conversations);
  useEffect(() => {
    let live = true; setLoading(true); setFailed(false);
    void (async () => {
      const rows: ScopeOption[] = groups.current.map(group => ({ scope: { kind: "group", id: group.conversationId }, name: group.title }));
      let error = false;
      try {
        const result = await dispatchRef.current({ type: "list-assistants" });
        if (result?.ok && result.output?.kind === "web.assistant-library" && isAssistantLibrary(result.output.result)) {
          rows.unshift(...result.output.result.assistants.map(profile => ({ scope: { kind: "assistant" as const, id: profile.id }, name: profile.name })));
        } else error = true;
      } catch { error = true; }
      const group = groups.current[0];
      if (group) try {
        const result = await dispatchRef.current({ type: "read-projects", input: { conversationId: group.conversationId } });
        if (result?.ok && result.output?.kind === "web.projects" && isProjectResult(result.output.result) && result.output.result.kind === "assistant.projects") {
          rows.push(...result.output.result.projects.map(project => ({ scope: { kind: "project" as const, id: project.id }, name: project.name })));
        } else error = true;
      } catch { error = true; }
      if (live) { setOptions(rows); setFailed(error); setLoading(false); }
    })();
    return () => { live = false; };
  }, [revision]);
  useEffect(() => {
    const guard = (next: () => void) => memoryGuard.current ? memoryGuard.current(next) : next();
    navigationGuard.current = guard;
    return () => { if (navigationGuard.current === guard) navigationGuard.current = undefined; };
  }, [navigationGuard]);
  const key = (scope: MemoryScope) => JSON.stringify([scope.kind, scope.id]);
  const active = options.find(option => key(option.scope) === selected) ?? options[0];
  return <section className={memoryStyles.page} data-ui-memory-settings>
    <SettingsHeading title={t("memory")} description={t("memoryHint")}/>
    {loading ? <p className={memoryStyles.empty} role="status">{t("loading")}</p> : null}
    {failed ? <div className={memoryStyles.failure} role="alert">{t("unavailable")} <button className={buttons.button} data-size="compact" type="button" onClick={() => setRevision(value => value + 1)}>{t("retry")}</button></div> : null}
    {active ? <>
      <div className={memoryStyles.scope}><span>{t("scope")}</span><Select label={t("scope")} value={key(active.scope)} options={options.map(option => ({ value: key(option.scope), label: `${t(option.scope.kind === "assistant" ? "scopeAssistant" : option.scope.kind === "group" ? "scopeGroup" : "projectKnowledge")} · ${option.name}` }))}
        onValueChange={value => { const next = () => setSelected(value); if (memoryGuard.current) memoryGuard.current(next); else next(); }}/>
        {active.scope.kind === "project" ? <p>{t("scopeHintProject")}</p> : null}</div>
      <MemoryPanel key={key(active.scope)} scope={active.scope} dispatch={dispatch} navigationGuard={memoryGuard}/>
    </> : !loading && !failed ? <p className={styles["settings-empty"]}>{t("noScopes")}</p> : null}
  </section>;
}
