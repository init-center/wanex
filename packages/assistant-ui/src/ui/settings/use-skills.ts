import { useEffect, useLayoutEffect, useRef, useState } from "react";
import type { SkillDetail, SkillImportPreview, SkillLibraryPort, SkillLibraryReadModel, SkillSummary } from "@wanex/assistant/skills";
import { useSettingsOperation } from "./use-operation.js";

export type SkillFailure = "import" | "change" | "conflict" | "detail";
const address = (row: SkillSummary) => ({ id: row.id, ...(row.projectId ? { projectId: row.projectId } : {}) });

/** Local admission/publication only; mutations retain their exact library CAS. */
export function useSkills(library: SkillLibraryPort) {
  const [projectId, setProjectId] = useState("");
  const [data, setData] = useState<SkillLibraryReadModel>();
  const [projects, setProjects] = useState<SkillLibraryReadModel["projects"]>([]);
  const [loading, setLoading] = useState(true), [loadError, setLoadError] = useState(false), [reload, setReload] = useState(0);
  const [selected, setSelected] = useState<SkillSummary>(), [detail, setDetail] = useState<SkillDetail>();
  const [preview, setPreview] = useState<SkillImportPreview>(), [destination, setDestination] = useState("");
  const [conflict, setConflict] = useState<SkillSummary>(), [needsConflictRead, setNeedsConflictRead] = useState(false);
  const [removing, setRemoving] = useState<SkillSummary>(), [removeBlocked, setRemoveBlocked] = useState(false);
  const [error, setError] = useState<SkillFailure>();
  const failure = useRef<SkillFailure>("change"), live = useRef(false);
  useLayoutEffect(() => { live.current = true; return () => { live.current = false; }; }, []);
  const operation = useSettingsOperation(() => setError(undefined), () => setError(failure.current));
  function run<T>(kind: SkillFailure, request: () => Promise<T>, settle: (result: T) => void) {
    if (operation.isBusy()) return Promise.resolve();
    failure.current = kind;
    return operation.run(request, settle);
  }
  useEffect(() => {
    let active = true;
    setLoading(true); setLoadError(false);
    void library.list(projectId ? { projectId } : {}).then(value => { if (active) { setData(value); setProjects(value.projects); } })
      .catch(() => { if (active) setLoadError(true); }).finally(() => { if (active) setLoading(false); });
    return () => { active = false; };
  }, [library, projectId, reload]);
  function refresh() { setReload(value => value + 1); }
  function changeProject(id: string) { if (id === projectId) return; setData(undefined); setProjectId(id); setError(undefined); }
  function close() {
    if (operation.isBusy()) return;
    setPreview(undefined); setSelected(undefined); setDetail(undefined); setConflict(undefined); setNeedsConflictRead(false); setError(undefined);
  }
  function show(row: SkillSummary) {
    if (operation.isBusy()) return;
    setSelected(row); setDetail(undefined);
    return readDetail(row);
  }
  function readDetail(row = selected) {
    if (!row) return;
    return run("detail", () => library.detail(address(row)), value => { setDetail(value); setSelected(value); });
  }
  function choose(files: FileList | null) {
    if (!files?.length) return;
    const source = Array.from(files);
    return run("import", async () => {
      if (source.length > 128 || source.reduce((size, file) => size + file.size, 0) > 2 * 1024 * 1024) throw new Error();
      const encoded = await Promise.all(source.map(async file => {
        const path = (file.webkitRelativePath ?? "").split("/").slice(1).join("/") || file.name;
        const bytes = new Uint8Array(await file.arrayBuffer());
        let binary = ""; for (const byte of bytes) binary += String.fromCharCode(byte);
        return { path, content: btoa(binary) };
      }));
      if (!live.current) throw new Error();
      return library.preview({ files: encoded });
    }, value => { setPreview(value); setDestination(projectId); });
  }
  function readConflict() {
    if (!preview) return;
    return run("conflict", () => library.list(destination ? { projectId: destination } : {}), value => {
      const existing = value.skills.find(row => row.name === preview.name && row.scope === (destination ? "project" : "personal") && (row.projectId ?? "") === destination);
      if (existing) { setConflict(existing); setNeedsConflictRead(false); } else setError("conflict");
    });
  }
  useEffect(() => { if (needsConflictRead) void readConflict(); }, [needsConflictRead]);
  function save(expectedRevision: number | null = null) {
    if (!preview || needsConflictRead) return;
    return run("import", () => library.import({ token: preview.token, ...(destination ? { projectId: destination } : {}), expectedRevision }), result => {
      if (result.kind === "skill.conflict") { setConflict(undefined); setNeedsConflictRead(true); return; }
      setPreview(undefined); setConflict(undefined); setError(undefined);
      if (projectId === destination) refresh(); else changeProject(destination);
    });
  }
  function enabled(row: SkillSummary, value: boolean) {
    if (loading) return;
    return run("change", () => library.setEnabled({ ...address(row), enabled: value, expectedRevision: row.revision }), result => {
      if (result.kind === "skill.conflict") setError("conflict");
      refresh();
    });
  }
  function remove() {
    if (!removing || removeBlocked) return;
    return run("change", () => library.remove({ ...address(removing), expectedRevision: removing.revision }), result => {
      if (result.kind === "skill.conflict") { setRemoveBlocked(true); setError("conflict"); return; }
      setRemoving(undefined); setSelected(undefined); setDetail(undefined); refresh();
    });
  }
  function refreshRemoval() {
    if (!removing) return;
    return run("detail", () => library.detail(address(removing)), value => { setRemoving(value); setDetail(value); setSelected(value); setRemoveBlocked(false); });
  }
  return { ...operation, data, projects, loading, loadError, refresh, projectId, changeProject, selected, detail, show, readDetail, preview, choose, destination,
    setDestination: (value: string) => { if (!operation.isBusy()) { setDestination(value); setConflict(undefined); setNeedsConflictRead(false); setError(undefined); } },
    conflict, cancelConflict: () => { setConflict(undefined); setError(undefined); }, needsConflictRead, readConflict, save, close, enabled,
    removing, beginRemoval: (row: SkillSummary) => { setRemoving(row); setRemoveBlocked(false); setError(undefined); },
    cancelRemoval: () => { if (!operation.isBusy()) { setRemoving(undefined); setError(undefined); } }, remove, removeBlocked, refreshRemoval,
    error, pickProject: (pick: () => Promise<string | undefined>) => run("change", pick, id => { if (id) changeProject(id); }),
  };
}
