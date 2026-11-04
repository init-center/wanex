import { useEffect, useRef, useState, type ReactNode } from "react";
import type { SkillDetail, SkillImportPreview, SkillLibraryPort, SkillLibraryReadModel, SkillSummary } from "@wanex/assistant/skills";
import { useAppTranslation } from "../../i18n/provider.js";
import { ArrowLeft, Copy, FileImport, Plus, Trash2 } from "../icons/index.js";
import { Select } from "../primitives/select.js";
import { Switch } from "../primitives/switch.js";
import { ConfirmDialog } from "../primitives/confirm-dialog.js";
import type { SettingsNavigationGuard } from "./assistants.js";
import styles from "./capabilities.module.css";

export function SkillsSection({ library, navigationGuard, pickProject }: { readonly library: SkillLibraryPort; readonly navigationGuard: SettingsNavigationGuard; readonly pickProject?: () => Promise<string | undefined> }): ReactNode {
  const { t } = useAppTranslation("settings");
  const [data, setData] = useState<SkillLibraryReadModel>();
  const [projectId, setProjectId] = useState("");
  const [scope, setScope] = useState<"all" | "personal" | "project">("all");
  const [query, setQuery] = useState("");
  const [detail, setDetail] = useState<SkillDetail>();
  const [preview, setPreview] = useState<SkillImportPreview>();
  const [destination, setDestination] = useState("");
  const [conflict, setConflict] = useState<SkillSummary>();
  const [removing, setRemoving] = useState<SkillSummary>();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<"load" | "import" | "change" | "conflict">();
  const [copied, setCopied] = useState(false);
  const [discard, setDiscard] = useState<{ next: () => void }>();
  const input = useRef<HTMLInputElement>(null), add = useRef<HTMLButtonElement>(null), back = useRef<HTMLButtonElement>(null);
  const generation = useRef(0);
  const state = useRef({ busy, preview }); state.current = { busy, preview };
  useEffect(() => {
    const guard = (next: () => void) => { if (state.current.busy) return; if (state.current.preview) setDiscard({ next }); else next(); };
    navigationGuard.current = guard;
    return () => { if (navigationGuard.current === guard) navigationGuard.current = undefined; generation.current++; };
  }, [navigationGuard]);
  async function load(selectedProject = projectId, clearError = true) {
    const version = ++generation.current;
    if (clearError) setError(undefined);
    try { const result = await library.list(selectedProject ? { projectId: selectedProject } : {}); if (version === generation.current) setData(result); }
    catch { if (version === generation.current) setError("load"); }
  }
  useEffect(() => { setData(undefined); setDetail(undefined); void load(); }, [library, projectId]);
  function closePreview() { setPreview(undefined); setConflict(undefined); setError(undefined); add.current?.focus(); }
  async function choose(files: FileList | null) {
    if (!files?.length || busy) return;
    setBusy(true); setError(undefined);
    try {
      if (files.length > 128 || Array.from(files).reduce((n, f) => n + f.size, 0) > 2 * 1024 * 1024) throw new Error();
      const encoded = await Promise.all(Array.from(files).map(async file => {
        const path = (file.webkitRelativePath ?? "").split("/").slice(1).join("/") || file.name;
        const bytes = new Uint8Array(await file.arrayBuffer());
        let binary = ""; for (const byte of bytes) binary += String.fromCharCode(byte);
        return { path, content: btoa(binary) };
      }));
      setPreview(await library.preview({ files: encoded })); setDestination(projectId);
      requestAnimationFrame(() => back.current?.focus());
    } catch { setError("import"); } finally { setBusy(false); if (input.current) input.current.value = ""; }
  }
  async function save(expectedRevision: number | null = null) {
    if (!preview || busy) return;
    setBusy(true); setError(undefined);
    try {
      const result = await library.import({ token: preview.token, ...(destination ? { projectId: destination } : {}), expectedRevision });
      if (result.kind === "skill.conflict") {
        const fresh = await library.list(destination ? { projectId: destination } : {});
        const existing = fresh.skills.find(s => s.name === preview.name && s.scope === (destination ? "project" : "personal"));
        if (existing) setConflict(existing); else setError("conflict");
        return;
      }
      closePreview(); setQuery(""); setProjectId(destination); await load(destination);
    } catch { setError("import"); } finally { setBusy(false); }
  }
  async function enabled(row: SkillSummary, value: boolean) {
    setBusy(true); setError(undefined);
    try {
      const result = await library.setEnabled({ id: row.id, ...(row.projectId ? { projectId: row.projectId } : {}), enabled: value, expectedRevision: row.revision });
      if (result.kind === "skill.conflict") setError("conflict");
      await load(projectId, result.kind !== "skill.conflict");
      if (detail?.id === row.id) setDetail(await library.detail({ id: row.id, ...(row.projectId ? { projectId: row.projectId } : {}) }));
    } catch { setError("change"); } finally { setBusy(false); }
  }
  async function show(row: SkillSummary) {
    setBusy(true); setError(undefined);
    try { setDetail(await library.detail({ id: row.id, ...(row.projectId ? { projectId: row.projectId } : {}) })); requestAnimationFrame(() => back.current?.focus()); }
    catch { setError("load"); } finally { setBusy(false); }
  }
  async function selectScope(value: string) {
    if (busy) return;
    if (value !== "pick") { setQuery(""); setScope("all"); setProjectId(value === "personal" ? "" : value.slice(8)); return; }
    if (!pickProject) return;
    setBusy(true); setError(undefined);
    try { const id = await pickProject(); if (id) { setQuery(""); setScope("all"); setProjectId(id); } }
    catch { setError("change"); } finally { setBusy(false); }
  }
  const projectOptions = [{ value: "personal", label: t("personalSkills") }, ...(data?.projects ?? []).map(p => ({ value: `project:${p.id}`, label: p.name }))];
  const visible = data?.skills.filter(s => (scope === "all" || s.scope === scope) && `${s.name} ${s.description}`.toLocaleLowerCase().includes(query.toLocaleLowerCase()));
  return <section className={styles.page} data-ui-skills-settings>
    <input ref={input} type="file" multiple {...{ webkitdirectory: "" }} className={styles.hidden} onChange={e => void choose(e.currentTarget.files)} aria-label={t("importFolder")} />
    {preview ? <>
      <div className={styles.heading}><button ref={back} className={styles.button} onClick={closePreview} disabled={busy}><ArrowLeft size={16}/>{t("back")}</button><h2>{t("skillPreview")}</h2></div>
      <div className={styles.panel}><h3>{preview.name}</h3><p className={styles.muted}>{preview.description}</p>
        <label>{t("skillDestination")} <Select name="skillDestination" label={t("skillDestination")} value={destination ? `project:${destination}` : "personal"} disabled={busy} onValueChange={value => { setDestination(value === "personal" ? "" : value.slice(8)); setConflict(undefined); }} options={projectOptions} /></label>
        <pre className={styles.code}>{preview.instructions}</pre><details className={styles.disclosure}><summary>{t("skillFiles")} · {preview.files.length}</summary><pre className={styles.code}>{preview.files.join("\n")}</pre></details>
        <div className={styles.actions}><button className={styles.button} onClick={closePreview} disabled={busy}>{t("cancel")}</button><button className={styles.button} data-primary="true" disabled={busy} onClick={() => void save()}><FileImport size={16}/>{t("importConfirm")}</button></div>
      </div>
    </> : detail ? <>
      <div className={styles.heading}><button ref={back} className={styles.button} disabled={busy} onClick={() => { setDetail(undefined); requestAnimationFrame(() => document.querySelector<HTMLButtonElement>(`[data-ui-skill-id="${detail.id}"]`)?.focus()); }}><ArrowLeft size={16}/>{t("skills")}</button><Switch aria-label={t("enabled")} checked={detail.enabled} disabled={busy} onChange={e => void enabled(detail, e.currentTarget.checked)}/></div>
      <div><h2>{detail.name}</h2><p className={styles.muted}>{detail.description}</p></div>
      <div className={styles.panel}><h3>{t("skillInstructions")}</h3><pre className={styles.code}>{detail.instructions}</pre></div>
      <details className={styles.disclosure}><summary>{t("skillFiles")} · {detail.files.length}</summary><pre className={styles.code}>{detail.files.join("\n")}</pre></details>
      <div className={styles.panel}><h3>{t("skillPath")}</h3><code className={styles.path}>{detail.path}</code><div className={styles.actions}><button className={styles.button} onClick={() => { void navigator.clipboard.writeText(detail.path).then(() => setCopied(true)).catch(() => setError("change")); }}><Copy size={15}/>{t(copied ? "pathCopied" : "copyPath")}</button><button className={styles.button} data-danger="true" onClick={() => setRemoving(detail)}><Trash2 size={15}/>{t("skillRemove")}</button></div></div>
    </> : <>
      <div className={styles.heading}><h2>{t("skills")}</h2><button ref={add} className={styles.button} data-primary={data?.skills.length === 0 && !projectId ? "true" : undefined} disabled={busy} onClick={() => input.current?.click()}><Plus size={16}/>{t("importSkill")}</button></div>
      <div className={styles.toolbar}>
        {data && (data.skills.length > 0 || query) ? <input className={styles.search} data-ui-field type="search" placeholder={t("searchSkills")} aria-label={t("searchSkills")} value={query} onChange={e => setQuery(e.currentTarget.value)}/> : null}
        <Select name="skillScope" label={t("chooseProject")} variant="compact" value={projectId ? `project:${projectId}` : "personal"} placeholder={t("chooseProject")} disabled={busy || !data}
          onValueChange={value => void selectScope(value)} options={[...projectOptions, ...(pickProject ? [{ value: "pick", label: t("chooseOtherProject") }] : [])]} />
      </div>
      {projectId ? <div className={styles.filters}>{(["all", "personal", "project"] as const).map(id => <button key={id} aria-pressed={id === scope} onClick={() => setScope(id)}>{t(id === "all" ? "allSkills" : id === "personal" ? "personalSkills" : "projectSkills")}</button>)}</div> : null}
      {data === undefined ? <p role="status">{error ? null : t("skillsLoading")}</p> : visible?.length ? <ul className={styles.list}>{visible.map(row => <li className={styles.row} key={row.id}><button className={styles.rowMain} data-ui-skill-id={row.id} disabled={busy} onClick={() => { setCopied(false); void show(row); }}><strong>{row.name}</strong><span>{row.description}</span>{projectId ? <small>{t(row.scope === "personal" ? "personalSkills" : "projectSkills")}</small> : null}</button><Switch checked={row.enabled} disabled={busy} aria-label={`${row.name} · ${t("enabled")}`} onChange={e => void enabled(row, e.currentTarget.checked)}/></li>)}</ul> : <p className={styles.empty}>{t(query || (projectId && scope !== "all") ? "skillNoMatches" : "skillEmpty")}</p>}
    </>}
    {error ? <div role="alert"><p className={styles.error}>{t(error === "load" ? "skillLoadFailed" : error === "import" ? "skillImportFailed" : error === "conflict" ? "skillChanged" : "skillOperationFailed")}</p>{error === "load" ? <button className={styles.button} onClick={() => void load()}>{t("retry")}</button> : null}</div> : null}
    <ConfirmDialog open={!!conflict} title={t("skillImportConflict")} description={t("replaceSkillHint")} confirmLabel={t("replaceSkill")} busy={busy} onCancel={() => setConflict(undefined)} onConfirm={() => { const revision = conflict?.revision; setConflict(undefined); if (revision) void save(revision); }}/>
    <ConfirmDialog open={!!removing} title={t("skillRemoveTitle", { name: removing?.name ?? "" })} description={t("skillRemoveHint")} confirmLabel={t("skillRemove")} busy={busy} onCancel={() => setRemoving(undefined)} onConfirm={() => { if (!removing) return; setBusy(true); void library.remove({ id: removing.id, ...(removing.projectId ? { projectId: removing.projectId } : {}), expectedRevision: removing.revision }).then(result => { if (result.kind === "skill.conflict") { setError("conflict"); return; } setRemoving(undefined); setDetail(undefined); return load(); }).catch(() => setError("change")).finally(() => setBusy(false)); }}/>
    <ConfirmDialog open={!!discard} title={t("discardServerDraft")} description={t("discardServerDraftHint")} confirmLabel={t("discardChanges")} onCancel={() => setDiscard(undefined)} onConfirm={() => { const next = discard?.next; setPreview(undefined); setDiscard(undefined); next?.(); }}/>
  </section>;
}
