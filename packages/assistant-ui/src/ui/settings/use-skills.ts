import { useEffect, useLayoutEffect, useRef, useState } from "react";
import type { SkillDetail, SkillImportPreview, SkillLibraryPort, SkillLibraryReadModel, SkillSummary } from "@wanex/assistant/skills";
import { useSettingsOperation } from "./use-operation.js";

export type SkillFailure = "import" | "change" | "conflict" | "detail";
const address = (row: SkillSummary) => ({ id: row.id, ...(row.folderId ? { folderId: row.folderId } : {}) });

function encodeBytesBase64(bytes: Uint8Array): string {
  const CHUNK_SIZE = 0x8000;
  const parts: string[] = [];
  for (let offset = 0; offset < bytes.length; offset += CHUNK_SIZE) {
    parts.push(String.fromCharCode(...bytes.subarray(offset, offset + CHUNK_SIZE)));
  }
  return btoa(parts.join(""));
}

function encodeUtf8Base64(text: string): string {
  return encodeBytesBase64(new TextEncoder().encode(text));
}

/** Extract the editable Markdown body from a SKILL.md document with optional YAML frontmatter. */
export function stripSkillFrontmatter(markdown: string): string {
  const match = /^---\r?\n[\s\S]*?\r?\n---\r?\n?/.exec(markdown);
  const body = match ? markdown.slice(match[0].length) : markdown;
  return body.replace(/\r?\n$/, "");
}

/** Only single-file personal skills can be edited inline without dropping supporting files. */
export function canEditSkillInline(detail: SkillDetail | undefined): boolean {
  return detail !== undefined && detail.scope === "personal" && detail.files.every(file => file === "SKILL.md");
}

/** Local admission/publication only; mutations retain their exact library CAS. */
export function useSkills(library: SkillLibraryPort) {
  const [data, setData] = useState<SkillLibraryReadModel>();
  const [loading, setLoading] = useState(true), [loadError, setLoadError] = useState(false), [reload, setReload] = useState(0);
  const [selected, setSelected] = useState<SkillSummary>(), [detail, setDetail] = useState<SkillDetail>();
  const [preview, setPreview] = useState<SkillImportPreview>();
  const [conflict, setConflict] = useState<SkillSummary>(), [needsConflictRead, setNeedsConflictRead] = useState(false);
  const [removing, setRemoving] = useState<SkillSummary>(), [removeBlocked, setRemoveBlocked] = useState(false);
  const [error, setError] = useState<SkillFailure>();
  const [notice, setNotice] = useState<"saved" | "removed">();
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
    void library.list().then(value => { if (active) { setData(value); } })
      .catch(() => { if (active) setLoadError(true); }).finally(() => { if (active) setLoading(false); });
    return () => { active = false; };
  }, [library, reload]);
  function refresh() { setReload(value => value + 1); }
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
        return { path, content: encodeBytesBase64(bytes) };
      }));
      if (!live.current) throw new Error();
      return library.preview({ files: encoded });
    }, value => { setPreview(value); });
  }
  function readConflict() {
    if (!preview) return;
    return run("conflict", () => library.list(), value => {
      const existing = value.skills.find(row => row.name === preview.name && row.scope === "personal");
      if (existing) { setConflict(existing); setNeedsConflictRead(false); } else setError("conflict");
    });
  }
  useEffect(() => { if (needsConflictRead) void readConflict(); }, [needsConflictRead]);
  function save(expectedRevision: number | null = null) {
    if (!preview || needsConflictRead) return;
    return run("import", () => library.import({ token: preview.token, expectedRevision }), result => {
      if (result.kind === "skill.conflict") { setConflict(undefined); setNeedsConflictRead(true); return; }
      setPreview(undefined); setConflict(undefined); setError(undefined);
      setNotice("saved");
      refresh();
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
      setRemoving(undefined); setSelected(undefined); setDetail(undefined); setNotice("removed"); refresh();
    });
  }
  function refreshRemoval() {
    if (!removing) return;
    return run("detail", () => library.detail(address(removing)), value => { setRemoving(value); setDetail(value); setSelected(value); setRemoveBlocked(false); });
  }
  function updatePersonal(content: string, expectedRevision: number, accepted: () => void) {
    return run("import", async () => {
      const staged = await library.preview({ files: [{ path: "SKILL.md", content: encodeUtf8Base64(content) }] });
      return library.import({ token: staged.token, expectedRevision });
    }, result => {
      if (result.kind === "skill.conflict") { setError("conflict"); return; }
      setSelected(undefined); setDetail(undefined); setError(undefined);
      setNotice("saved");
      accepted();
      refresh();
    });
  }
  return { ...operation, data, loading, loadError, refresh, selected, detail, show, readDetail, preview, choose,
    create: (content: string, accepted: () => void) => run("import", () => library.preview({ files: [{ path: "SKILL.md", content: encodeUtf8Base64(content) }] }), value => { setPreview(value); accepted(); }),
    updatePersonal,
    conflict, cancelConflict: () => { setConflict(undefined); setError(undefined); }, needsConflictRead, readConflict, save, close, enabled,
    removing, beginRemoval: (row: SkillSummary) => { setRemoving(row); setRemoveBlocked(false); setError(undefined); },
    cancelRemoval: () => { if (!operation.isBusy()) { setRemoving(undefined); setError(undefined); } }, remove, removeBlocked, refreshRemoval,
    error, notice, clearNotice: () => setNotice(undefined),
  };
}
