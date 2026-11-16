import { useListLayoutMotion } from "../primitives/use-list-layout-motion.js";
import { useEffect, useRef, useState, type ReactNode } from "react";
import type { SkillLibraryPort } from "@wanex/assistant/skills";
import { useAppTranslation } from "../../i18n/provider.js";
import { Download } from "../icons/index.js";
import { Select } from "../primitives/select.js";
import { Switch } from "../primitives/switch.js";
import { Segmented } from "../primitives/segmented.js";
import type { SettingsNavigationGuard } from "./assistants.js";
import { SettingsHeading } from "./heading.js";
import { SettingsConfirmation } from "./confirmation.js";
import { SkillDialog } from "./skill-dialog.js";
import { useSkills } from "./use-skills.js";
import styles from "./skills.module.css";
import actions from "../primitives/styles.module.css";

interface SkillsProps { readonly library: SkillLibraryPort; readonly navigationGuard: SettingsNavigationGuard; readonly pickProject?: () => Promise<string | undefined> }
export function SkillsSection(props: SkillsProps): ReactNode {
  const [owner, setOwner] = useState({ library: props.library, generation: 0 });
  if (owner.library !== props.library) setOwner({ library: props.library, generation: owner.generation + 1 });
  return <SkillsContent key={owner.generation} {...props}/>;
}
function SkillsContent({ library, navigationGuard, pickProject }: SkillsProps): ReactNode {
  const { t } = useAppTranslation("settings");
  const model = useSkills(library);
  const [scope, setScope] = useState<"all" | "personal" | "project">("all"), [query, setQuery] = useState("");
  const listMotion = useListLayoutMotion(model.projectId);
  const [discard, setDiscard] = useState<{ next: () => void }>();
  const input = useRef<HTMLInputElement>(null), add = useRef<HTMLButtonElement>(null);
  const editorReturn = useRef<HTMLElement | null>(null), confirmationReturn = useRef<HTMLElement | null>(null);
  const current = useRef(model); current.current = model;
  function remember() { editorReturn.current = document.activeElement instanceof HTMLElement ? document.activeElement : add.current; }
  function guard(next: () => void) {
    if (current.current.isBusy()) return;
    if (current.current.preview) { confirmationReturn.current = document.activeElement instanceof HTMLElement ? document.activeElement : null; setDiscard({ next }); }
    else next();
  }
  useEffect(() => { navigationGuard.current = guard; return () => { if (navigationGuard.current === guard) navigationGuard.current = undefined; }; }, [navigationGuard]);
  useEffect(() => { setScope("all"); setQuery(""); }, [model.projectId]);
  const projects = [{ value: "personal", label: t("personalSkills") }, ...model.projects.map(project => ({ value: `project:${project.id}`, label: project.name }))];
  const visible = model.data?.skills.filter(row => (scope === "all" || row.scope === scope) && `${row.name} ${row.description}`.toLocaleLowerCase().includes(query.toLocaleLowerCase()));
  const modal = !!(model.preview || model.selected);
  const errorText = model.error ? t(model.error === "import" ? "skillImportFailed" : model.error === "conflict" ? "skillChanged" : model.error === "detail" ? "skillDetailFailed" : "skillOperationFailed") : undefined;
  return <section className={styles.page} data-ui-skills-settings>
    <input ref={input} type="file" multiple {...{ webkitdirectory: "" }} hidden onChange={event => { void model.choose(event.currentTarget.files); event.currentTarget.value = ""; }} aria-label={t("importFolder")} />
    <SettingsHeading title={t("skills")} description={t("skillsHint")}>
      <button ref={add} type="button" className={actions.button} data-primary="true" data-ui-skill-add disabled={model.busy && !modal} onClick={() => { remember(); input.current?.click(); }}><Download size={16}/>{t("importSkill")}</button>
    </SettingsHeading>
    <div className={styles.group} data-ui-skill-group>
      <div className={styles.toolbar}>
        <Select name="skillScope" label={t("chooseProject")} variant="compact" value={model.projectId ? `project:${model.projectId}` : "personal"} disabled={(model.busy || model.loading) && !modal}
          onValueChange={value => { if (model.isBusy()) return; if (value === "pick") { if (pickProject) void model.pickProject(pickProject); } else model.changeProject(value === "personal" ? "" : value.slice(8)); }} options={[...projects, ...(pickProject ? [{ value: "pick", label: t("chooseOtherProject") }] : [])]} />
        {(model.data?.skills.length ?? 0) > 5 || query ? <input className={styles.search} data-ui-field type="search" placeholder={t("searchSkills")} aria-label={t("searchSkills")} value={query} onChange={event => setQuery(event.currentTarget.value)}/> : null}
      </div>
      {model.projectId ? <Segmented label={t("skillDestination")} value={scope} onChange={setScope} options={(["all", "personal", "project"] as const).map(value => ({ value, label: t(value === "all" ? "allSkills" : value === "personal" ? "personalSkills" : "projectSkills") }))}/> : null}
      {model.loadError ? <div className={styles.feedback} role="alert"><p>{t("skillLoadFailed")}</p><button className={actions.button} disabled={model.busy} data-ui-skill-list-retry onClick={model.refresh}>{t("retry")}</button></div> : null}
      {!model.data ? model.loading ? <p className={styles.muted} role="status">{t("skillsLoading")}</p> : null : visible?.length ? <ul ref={listMotion} className={styles.list} data-ui-skill-list aria-busy={model.loading}>{visible.map(row => <li className={styles.row} key={row.id} data-ui-skill-row data-ui-list-item={row.id}>
        <button className={styles.rowMain} data-ui-skill-id={row.id} disabled={(model.busy || model.loading) && !modal} onClick={() => { remember(); void model.show(row); }}><strong>{row.name}</strong><span>{row.description}</span>{model.projectId && scope === "all" ? <small>{t(row.scope === "personal" ? "personalSkills" : "projectSkills")}</small> : null}</button>
        <Switch checked={row.enabled} disabled={model.busy || model.loading} aria-label={`${row.name} · ${t("enabled")}`} onChange={event => void model.enabled(row, event.currentTarget.checked)}/>
      </li>)}</ul> : <p className={styles.muted}>{t(query || (model.projectId && scope !== "all") ? "skillNoMatches" : "skillEmpty")}</p>}
    </div>
    {!modal && errorText ? <div role="alert" className={styles.feedback}><p>{errorText}</p></div> : null}
    {modal ? <SkillDialog model={model} projects={projects} error={errorText} returnFocus={editorReturn} fallbackFocus={add} onClose={() => guard(model.close)}
      confirmation={discard ? <SettingsConfirmation title={t("discardServerDraft")} description={t("discardServerDraftHint")} confirmLabel={t("discardChanges")} cancelLabel={t("cancel")} busy={false} isBusy={model.isBusy} returnFocus={confirmationReturn} fallbackFocus={add} qa="skill-discard" onCancel={() => setDiscard(undefined)} onConfirm={() => { const next = discard.next; confirmationReturn.current = editorReturn.current; setDiscard(undefined); next(); }}/> : null}/>: null}
  </section>;
}
