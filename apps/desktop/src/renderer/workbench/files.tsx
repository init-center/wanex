import { useCallback, useEffect, useRef, useState, type ReactNode } from "react";
import {
  AtSign,
  Check,
  ChevronDown,
  ChevronRight,
  Copy,
  ExternalLink,
  FileCode,
  FileText,
  Folder,
  FolderOpen,
  GitPullRequest,
  Minus,
  Plus,
  RefreshCw,
  RotateCcw,
  Search,
  Sparkles,
  X,
} from "@wanex/assistant-ui/icons";
import { FileDiffView, MarkdownCodeBlock, useAppTranslation, type AppProps } from "@wanex/assistant-ui/client";
import type {
  WorkbenchBridge,
  WorkspaceContentMatch,
  WorkspaceContentSearchResult,
  WorkspaceDirectoryEntry,
  WorkspaceDirectoryListing,
  WorkspaceFilePreview,
  WorkspaceFileSearchResult,
  WorkspaceGitCommitResult,
  WorkspaceGitDiff,
  WorkspaceGitEntry,
  WorkspaceGitStatus,
} from "../../workbench/bridge.js";

type Input = Parameters<NonNullable<AppProps["workspaceTools"]>["render"]>[0];
type ExplorerMode = "files" | "changes";
type SearchMode = "files" | "text";

function formatSize(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

function statusBadge(entry: WorkspaceGitEntry): string {
  if (entry.untracked) return "?";
  const code = (entry.indexStatus !== " " ? entry.indexStatus : entry.workTreeStatus).trim();
  return code || "M";
}

function formatAdoptedFile(preview: WorkspaceFilePreview): string {
  const fence = preview.content.includes("```") ? "~~~~" : "```";
  const body = preview.content.slice(0, 20_000);
  return `${preview.relativePath}\n${fence}${preview.language === "text" ? "" : preview.language}\n${body}\n${fence}`;
}

function formatAdoptedDiff(diff: WorkspaceGitDiff): string {
  const fence = diff.diff.includes("```") ? "~~~~" : "```";
  const body = diff.diff.slice(0, 20_000);
  return `${diff.relativePath}${diff.staged ? " (staged)" : ""}\n${fence}diff\n${body}\n${fence}`;
}

export interface CodeSelectionSnippet {
  readonly startLine: number;
  readonly endLine: number;
  readonly text: string;
}

export function formatLineRangeLabel(startLine: number, endLine: number): string {
  return startLine === endLine ? `L${startLine}` : `L${startLine}-L${endLine}`;
}

export function resolveLineRangeInText(
  content: string,
  selectedText: string,
  charOffset?: number,
): CodeSelectionSnippet | undefined {
  const trimmed = selectedText.replace(/\r\n/gu, "\n");
  if (trimmed.trim().length === 0) return undefined;
  const normalizedContent = content.replace(/\r\n/gu, "\n");
  const startIndex =
    charOffset !== undefined && charOffset >= 0 && charOffset <= normalizedContent.length
      ? charOffset
      : normalizedContent.indexOf(trimmed);
  if (startIndex < 0) return undefined;
  let startLine = 1;
  for (let i = 0; i < startIndex; i += 1) {
    if (normalizedContent[i] === "\n") startLine += 1;
  }
  const withoutTrailingNewline = trimmed.endsWith("\n") ? trimmed.slice(0, -1) : trimmed;
  let lineBreaks = 0;
  for (let i = 0; i < withoutTrailingNewline.length; i += 1) {
    if (withoutTrailingNewline[i] === "\n") lineBreaks += 1;
  }
  return {
    startLine,
    endLine: startLine + lineBreaks,
    text: withoutTrailingNewline,
  };
}

export function formatLineRangeMention(
  preview: Pick<WorkspaceFilePreview, "relativePath" | "language">,
  snippet: CodeSelectionSnippet,
): string {
  const fence = snippet.text.includes("```") ? "~~~~" : "```";
  const lang = preview.language === "text" ? "" : preview.language;
  const ref = `@${preview.relativePath}#${formatLineRangeLabel(snippet.startLine, snippet.endLine)}`;
  return `${ref}\n${fence}${lang}\n${snippet.text.slice(0, 12_000)}\n${fence}`;
}

function ancestorDirectories(relativePath: string): readonly string[] {
  const parts = relativePath.split("/").filter(Boolean);
  const dirs: string[] = [""];
  for (let i = 0; i < parts.length - 1; i += 1) {
    dirs.push(parts.slice(0, i + 1).join("/"));
  }
  return dirs;
}

export function formatGitActionPrompt(
  prompt: string,
  entries: readonly WorkspaceGitEntry[],
  activeDiff?: WorkspaceGitDiff,
): string {
  const list = entries
    .slice(0, 25)
    .map((entry) => `- ${statusBadge(entry)} @${entry.path}`)
    .join("\n");
  const overflow = entries.length > 25 ? `\n- … (+${entries.length - 25} more)` : "";
  const sections = [prompt];
  if (list.length > 0) sections.push(`${list}${overflow}`);
  if (activeDiff && !activeDiff.empty) sections.push(formatAdoptedDiff(activeDiff));
  return sections.join("\n\n");
}

export function formatContentMatchMention(match: WorkspaceContentMatch): string {
  const fence = match.preview.includes("```") ? "~~~~" : "```";
  return `@${match.path}#L${match.line}\n${fence}\n${match.preview}\n${fence}`;
}

export function FilesView({
  id,
  bridge,
  onTitle,
  onAdopt,
  requestedFile,
  defaultWorkspacePath,
  sessionId,
}: Input & { readonly bridge: WorkbenchBridge }): ReactNode {
  const { t } = useAppTranslation("workbench");
  const titleRef = useRef(onTitle);
  titleRef.current = onTitle;
  const mounted = useRef(true);
  const autoAttempted = useRef(false);
  const openingRef = useRef(false);
  const codeContainerRef = useRef<HTMLDivElement>(null);
  const handledRequestNonce = useRef<number | undefined>(undefined);
  const [pendingRequestedFile, setPendingRequestedFile] = useState<string>();
  const [selectedSnippet, setSelectedSnippet] = useState<CodeSelectionSnippet>();

  const [rootName, setRootName] = useState<string>();
  const [cwd, setCwd] = useState<string>();
  const [mode, setMode] = useState<ExplorerMode>("files");
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState(false);

  const [dirs, setDirs] = useState<Readonly<Record<string, WorkspaceDirectoryListing>>>({});
  const [expanded, setExpanded] = useState<ReadonlySet<string>>(() => new Set([""]));
  const [selectedFile, setSelectedFile] = useState<string>();
  const [preview, setPreview] = useState<WorkspaceFilePreview>();
  const [loadingFile, setLoadingFile] = useState(false);

  const [gitStatus, setGitStatus] = useState<WorkspaceGitStatus>();
  const [selectedGit, setSelectedGit] = useState<{ readonly path: string; readonly staged: boolean; readonly untracked: boolean }>();
  const [gitDiff, setGitDiff] = useState<WorkspaceGitDiff>();
  const [loadingDiff, setLoadingDiff] = useState(false);
  const [gitBusy, setGitBusy] = useState(false);
  const [commitMessage, setCommitMessage] = useState("");
  const [commitError, setCommitError] = useState<string>();
  const [commitResult, setCommitResult] = useState<WorkspaceGitCommitResult>();
  const [pendingDiscardPath, setPendingDiscardPath] = useState<string>();

  const [searchMode, setSearchMode] = useState<SearchMode>("files");
  const [searchQuery, setSearchQuery] = useState("");
  const [searchResult, setSearchResult] = useState<WorkspaceFileSearchResult>();
  const [contentSearchResult, setContentSearchResult] = useState<WorkspaceContentSearchResult>();
  const [searching, setSearching] = useState(false);
  const [copiedPath, setCopiedPath] = useState<string>();
  const copiedTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const searchSeq = useRef(0);

  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
      if (copiedTimer.current !== undefined) clearTimeout(copiedTimer.current);
    };
  }, []);

  const copyRelativePath = useCallback((relativePath: string): void => {
    void navigator.clipboard?.writeText(relativePath).then(() => {
      if (!mounted.current) return;
      setCopiedPath(relativePath);
      if (copiedTimer.current !== undefined) clearTimeout(copiedTimer.current);
      copiedTimer.current = setTimeout(() => {
        if (mounted.current) setCopiedPath((current) => (current === relativePath ? undefined : current));
      }, 1600);
    }).catch(() => {});
  }, []);

  const revealPath = useCallback(
    (relativePath: string): void => {
      void bridge.request({ type: "files-reveal", id, relativePath }).catch(() => {
        if (mounted.current) setFailed(true);
      });
    },
    [bridge, id],
  );

  useEffect(() => {
    const trimmed = searchQuery.trim();
    if (!cwd || trimmed.length === 0) {
      searchSeq.current += 1;
      setSearchResult(undefined);
      setContentSearchResult(undefined);
      setSearching(false);
      return;
    }
    const seq = ++searchSeq.current;
    setSearching(true);
    const timer = window.setTimeout(() => {
      const request =
        searchMode === "text"
          ? ({ type: "files-grep", id, query: trimmed } as const)
          : ({ type: "files-search", id, query: trimmed } as const);
      void bridge
        .request(request)
        .then((result) => {
          if (!mounted.current || searchSeq.current !== seq) return;
          if (searchMode === "text") {
            setContentSearchResult(result as WorkspaceContentSearchResult);
            setSearchResult(undefined);
          } else {
            setSearchResult(result as WorkspaceFileSearchResult);
            setContentSearchResult(undefined);
          }
          setSearching(false);
        })
        .catch(() => {
          if (!mounted.current || searchSeq.current !== seq) return;
          setSearching(false);
        });
    }, 150);
    return () => window.clearTimeout(timer);
  }, [bridge, cwd, id, searchMode, searchQuery]);

  const loadDirectory = useCallback(
    async (relativePath: string): Promise<void> => {
      const listing = (await bridge.request({
        type: "files-list",
        id,
        relativePath,
      })) as WorkspaceDirectoryListing;
      if (!mounted.current) return;
      setDirs((current) => ({ ...current, [relativePath]: listing }));
    },
    [bridge, id],
  );

  const loadGitStatus = useCallback(async (): Promise<WorkspaceGitStatus | undefined> => {
    const status = (await bridge.request({
      type: "files-git-status",
      id,
    })) as WorkspaceGitStatus;
    if (!mounted.current) return undefined;
    setGitStatus(status);
    return status;
  }, [bridge, id]);

  const loadFile = useCallback(
    async (relativePath: string): Promise<void> => {
      setSelectedFile(relativePath);
      setSelectedSnippet(undefined);
      setLoadingFile(true);
      setFailed(false);
      try {
        const result = (await bridge.request({
          type: "files-read",
          id,
          relativePath,
        })) as WorkspaceFilePreview;
        if (!mounted.current) return;
        setPreview(result);
      } catch {
        if (mounted.current) setFailed(true);
      } finally {
        if (mounted.current) setLoadingFile(false);
      }
    },
    [bridge, id],
  );

  const openRequestedFile = useCallback(
    async (relativePath: string): Promise<void> => {
      const normalized = relativePath.replaceAll("\\", "/").replace(/^\/+/u, "");
      if (!normalized) return;
      setMode("files");
      const ancestors = ancestorDirectories(normalized);
      setExpanded((current) => {
        const next = new Set(current);
        for (const dir of ancestors) next.add(dir);
        return next;
      });
      await Promise.all(ancestors.map((dir) => loadDirectory(dir).catch(() => {})));
      await loadFile(normalized);
    },
    [loadDirectory, loadFile],
  );

  useEffect(() => {
    if (!requestedFile || handledRequestNonce.current === requestedFile.nonce) return;
    handledRequestNonce.current = requestedFile.nonce;
    if (cwd) {
      setPendingRequestedFile(undefined);
      void openRequestedFile(requestedFile.relativePath);
    } else {
      setPendingRequestedFile(requestedFile.relativePath);
    }
  }, [cwd, openRequestedFile, requestedFile]);

  const updateCodeSelection = useCallback((): void => {
    if (!preview || preview.binary) {
      setSelectedSnippet(undefined);
      return;
    }
    const container = codeContainerRef.current;
    const selection = window.getSelection();
    if (!container || !selection || selection.isCollapsed || selection.rangeCount === 0) {
      setSelectedSnippet(undefined);
      return;
    }
    const range = selection.getRangeAt(0);
    const codeEl = container.querySelector("pre code") ?? container;
    if (!codeEl.contains(range.commonAncestorContainer)) {
      setSelectedSnippet(undefined);
      return;
    }
    const text = selection.toString();
    let offset: number | undefined;
    try {
      const beforeRange = document.createRange();
      beforeRange.selectNodeContents(codeEl);
      beforeRange.setEnd(range.startContainer, range.startOffset);
      offset = beforeRange.toString().length;
    } catch {
      offset = undefined;
    }
    setSelectedSnippet(resolveLineRangeInText(preview.content, text, offset));
  }, [preview]);

  const loadDiff = useCallback(
    async (entry: { readonly path: string; readonly staged: boolean; readonly untracked: boolean }): Promise<void> => {
      setSelectedGit(entry);
      setLoadingDiff(true);
      setFailed(false);
      try {
        const result = (await bridge.request({
          type: "files-git-diff",
          id,
          relativePath: entry.path,
          staged: entry.staged,
          untracked: entry.untracked,
        })) as WorkspaceGitDiff;
        if (!mounted.current) return;
        setGitDiff(result);
      } catch {
        if (mounted.current) setFailed(true);
      } finally {
        if (mounted.current) setLoadingDiff(false);
      }
    },
    [bridge, id],
  );

  const openFolder = useCallback(async (options?: {
    readonly preferredCwd?: string;
    readonly sessionId?: string;
    readonly autoOnly?: boolean;
    readonly replace?: boolean;
  }): Promise<void> => {
    if (openingRef.current) return;
    openingRef.current = true;
    setBusy(true);
    setFailed(false);
    try {
      if (options?.replace) {
        await bridge.request({ type: "close", id }).catch(() => {});
        if (!mounted.current) return;
        setCwd(undefined);
        setRootName(undefined);
      }
      const opened = (await bridge.request({
        type: "files-open",
        id,
        ...(options?.preferredCwd ? { preferredCwd: options.preferredCwd } : {}),
        ...(options?.sessionId ? { sessionId: options.sessionId } : {}),
        ...(options?.autoOnly ? { autoOnly: true } : {}),
      })) as
        | { readonly rootName: string; readonly cwd: string }
        | undefined;
      if (!mounted.current || !opened) return;
      setRootName(opened.rootName);
      setCwd(opened.cwd);
      titleRef.current(opened.rootName);
      setExpanded(new Set([""]));
      setSelectedFile(undefined);
      setPreview(undefined);
      setSelectedSnippet(undefined);
      setSelectedGit(undefined);
      setGitDiff(undefined);
      setCommitError(undefined);
      setCommitResult(undefined);
      setPendingDiscardPath(undefined);
      await Promise.all([loadDirectory(""), loadGitStatus()]);
    } catch {
      if (mounted.current) setFailed(true);
    } finally {
      openingRef.current = false;
      if (mounted.current) setBusy(false);
    }
  }, [bridge, id, loadDirectory, loadGitStatus]);

  useEffect(() => {
    if (!defaultWorkspacePath || cwd || autoAttempted.current) return;
    autoAttempted.current = true;
    void openFolder({
      preferredCwd: defaultWorkspacePath,
      ...(sessionId ? { sessionId } : {}),
      autoOnly: true,
    });
  }, [cwd, defaultWorkspacePath, openFolder, sessionId]);

  useEffect(() => {
    if (!cwd || !pendingRequestedFile) return;
    const target = pendingRequestedFile;
    setPendingRequestedFile(undefined);
    void openRequestedFile(target);
  }, [cwd, openRequestedFile, pendingRequestedFile]);

  const mutateGitStaging = useCallback(
    async (action: "files-git-stage" | "files-git-unstage", paths?: readonly string[]): Promise<void> => {
      if (gitBusy) return;
      setGitBusy(true);
      setCommitError(undefined);
      setCommitResult(undefined);
      setPendingDiscardPath(undefined);
      try {
        const updated = (await bridge.request({
          type: action,
          id,
          ...(paths ? { paths } : {}),
        })) as WorkspaceGitStatus;
        if (!mounted.current) return;
        setGitStatus(updated);
        if (selectedGit) {
          const match = updated.entries.find((item) => item.path === selectedGit.path);
          if (!match) {
            setSelectedGit(undefined);
            setGitDiff(undefined);
          } else {
            const nextStaged = action === "files-git-stage"
              ? match.staged
              : selectedGit.staged && match.staged;
            void loadDiff({
              path: match.path,
              staged: nextStaged,
              untracked: match.untracked,
            });
          }
        }
      } catch (error) {
        if (mounted.current) {
          setCommitError(error instanceof Error ? error.message : String(error));
        }
      } finally {
        if (mounted.current) setGitBusy(false);
      }
    },
    [bridge, gitBusy, id, loadDiff, selectedGit],
  );

  const discardGitPath = useCallback(
    async (relativePath: string): Promise<void> => {
      if (gitBusy) return;
      setGitBusy(true);
      setCommitError(undefined);
      setCommitResult(undefined);
      setPendingDiscardPath(undefined);
      try {
        const updated = (await bridge.request({
          type: "files-git-discard",
          id,
          paths: [relativePath],
        })) as WorkspaceGitStatus;
        if (!mounted.current) return;
        setGitStatus(updated);
        if (selectedFile === relativePath) {
          void loadFile(relativePath);
        }
        if (selectedGit && selectedGit.path === relativePath) {
          const remaining = updated.entries.find((item) => item.path === relativePath);
          if (!remaining || (!selectedGit.staged && !remaining.modified)) {
            setSelectedGit(undefined);
            setGitDiff(undefined);
          } else {
            void loadDiff({
              path: remaining.path,
              staged: remaining.staged,
              untracked: remaining.untracked,
            });
          }
        }
      } catch (error) {
        if (mounted.current) {
          setCommitError(error instanceof Error ? error.message : String(error));
        }
      } finally {
        if (mounted.current) setGitBusy(false);
      }
    },
    [bridge, gitBusy, id, loadDiff, loadFile, selectedFile, selectedGit],
  );

  const submitCommit = useCallback(async (): Promise<void> => {
    const trimmed = commitMessage.trim();
    if (gitBusy || trimmed.length === 0) return;
    setGitBusy(true);
    setCommitError(undefined);
    setCommitResult(undefined);
    try {
      const result = (await bridge.request({
        type: "files-git-commit",
        id,
        message: trimmed,
      })) as WorkspaceGitCommitResult;
      if (!mounted.current) return;
      setCommitMessage("");
      setCommitResult(result);
      const updated = await loadGitStatus();
      if (!mounted.current) return;
      if (selectedGit && (!updated || !updated.entries.some((item) => item.path === selectedGit.path))) {
        setSelectedGit(undefined);
        setGitDiff(undefined);
      }
    } catch (error) {
      if (mounted.current) {
        setCommitError(error instanceof Error ? error.message : String(error));
      }
    } finally {
      if (mounted.current) setGitBusy(false);
    }
  }, [bridge, commitMessage, gitBusy, id, loadGitStatus, selectedGit]);

  async function refreshAll(): Promise<void> {
    if (busy || !cwd) return;
    setBusy(true);
    setFailed(false);
    try {
      const openPaths = [...expanded];
      await Promise.all([
        ...openPaths.map((dir) => loadDirectory(dir).catch(() => {})),
        loadGitStatus(),
      ]);
      if (selectedFile) await loadFile(selectedFile);
      if (selectedGit) await loadDiff(selectedGit);
    } catch {
      if (mounted.current) setFailed(true);
    } finally {
      if (mounted.current) setBusy(false);
    }
  }

  function toggleDir(relativePath: string): void {
    const next = new Set(expanded);
    if (next.has(relativePath)) {
      next.delete(relativePath);
      setExpanded(next);
      return;
    }
    next.add(relativePath);
    setExpanded(next);
    if (!dirs[relativePath]) {
      void loadDirectory(relativePath).catch(() => {
        if (mounted.current) setFailed(true);
      });
    }
  }

  const canAdopt =
    (mode === "files" && preview !== undefined && !preview.binary && preview.content.length > 0) ||
    (mode === "changes" && gitDiff !== undefined && !gitDiff.empty);

  function adoptCurrent(): void {
    if (mode === "files" && preview && !preview.binary && preview.content.length > 0) {
      onAdopt(formatAdoptedFile(preview));
    } else if (mode === "changes" && gitDiff && !gitDiff.empty) {
      onAdopt(formatAdoptedDiff(gitDiff));
    }
  }

  function renderTree(relativePath: string, depth: number): ReactNode {
    const listing = dirs[relativePath];
    if (!listing) return null;
    if (listing.entries.length === 0 && depth === 0) {
      return <p className="workbench-files-empty">{t("emptyFolder")}</p>;
    }
    return listing.entries.map((entry: WorkspaceDirectoryEntry) => {
      const isDir = entry.kind === "directory";
      const isOpen = isDir && expanded.has(entry.relativePath);
      const isSelected = !isDir && selectedFile === entry.relativePath;
      return (
        <div key={entry.relativePath}>
          <button
            type="button"
            className="workbench-tree-row"
            data-active={isSelected || undefined}
            data-ui-explorer-entry={entry.relativePath}
            style={{ paddingInlineStart: `${10 + depth * 14}px` }}
            onClick={() => (isDir ? toggleDir(entry.relativePath) : void loadFile(entry.relativePath))}
          >
            {isDir ? (
              <>
                {isOpen ? <ChevronDown size={13} /> : <ChevronRight size={13} />}
                <Folder size={14} />
              </>
            ) : (
              <>
                <span className="workbench-tree-spacer" aria-hidden="true" />
                {entry.name.endsWith(".md") || entry.name.endsWith(".txt") ? (
                  <FileText size={14} />
                ) : (
                  <FileCode size={14} />
                )}
              </>
            )}
            <span className="workbench-tree-name">{entry.name}</span>
          </button>
          {isDir && isOpen ? renderTree(entry.relativePath, depth + 1) : null}
        </div>
      );
    });
  }

  const stagedEntries = gitStatus?.isGitRepo ? gitStatus.entries.filter((entry) => entry.staged) : [];
  const unstagedEntries = gitStatus?.isGitRepo
    ? gitStatus.entries.filter((entry) => entry.modified || entry.untracked)
    : [];
  const changeCount = gitStatus?.isGitRepo ? gitStatus.entries.length : 0;

  if (!cwd) {
    return (
      <div className="workbench-tool workbench-files" data-ui-files-tool>
        {failed ? <p className="workbench-error" role="alert">{t("toolFailed")}</p> : null}
        <div className="workbench-files-welcome">
          <FolderOpen size={24} aria-hidden="true" />
          <p>{pendingRequestedFile ? t("chooseFolderForFile", { path: pendingRequestedFile }) : t("files")}</p>
          <button
            type="button"
            className="workbench-files-primary"
            data-ui-files-open
            disabled={busy}
            onClick={() => void openFolder()}
          >
            <FolderOpen size={15} />
            {t("openFolder")}
          </button>
        </div>
      </div>
    );
  }

  return (
    <div className="workbench-tool workbench-files" data-ui-files-tool>
      <header className="workbench-files-bar">
        <span className="workbench-files-root" title={cwd}>
          <FolderOpen size={14} aria-hidden="true" />
          <span>{rootName}</span>
        </span>
        <div className="workbench-files-modes" role="tablist" aria-label={t("files")}>
          <button
            type="button"
            role="tab"
            aria-selected={mode === "files"}
            data-ui-files-mode="files"
            onClick={() => setMode("files")}
          >
            {t("explorerFiles")}
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={mode === "changes"}
            data-ui-files-mode="changes"
            onClick={() => {
              setMode("changes");
              void loadGitStatus();
            }}
          >
            {t("explorerChanges")}
            {changeCount > 0 ? <span className="workbench-files-badge">{changeCount}</span> : null}
          </button>
        </div>
        <button
          type="button"
          className="workbench-files-icon"
          data-ui-files-change-folder
          aria-label={t("changeFolder")}
          title={t("changeFolder")}
          disabled={busy}
          onClick={() => void openFolder({ replace: true })}
        >
          <FolderOpen size={14} />
        </button>
        <button
          type="button"
          className="workbench-files-icon"
          aria-label={t("refresh")}
          title={t("refresh")}
          disabled={busy}
          onClick={() => void refreshAll()}
        >
          <RefreshCw size={14} />
        </button>
        <button
          type="button"
          className="workbench-adopt"
          data-ui-files-adopt
          disabled={!canAdopt}
          aria-label={t("addToChat")}
          title={t("addToChat")}
          onClick={adoptCurrent}
        >
          <Plus size={14} />
          <span>{t("addToChat")}</span>
        </button>
      </header>
      {failed ? <p className="workbench-error" role="alert">{t("toolFailed")}</p> : null}
      {mode === "files" ? (
        <div className="workbench-files-split">
          <div className="workbench-files-sidebar" role="tree" aria-label={t("explorerFiles")}>
            <div className="workbench-files-search-wrap">
              <label className="workbench-files-search">
                <Search size={13} aria-hidden="true" />
                <input
                  type="search"
                  value={searchQuery}
                  onChange={(event) => setSearchQuery(event.target.value)}
                  placeholder={t(searchMode === "text" ? "searchInFiles" : "searchFiles")}
                  aria-label={t(searchMode === "text" ? "searchInFiles" : "searchFiles")}
                  data-ui-explorer-search
                />
              </label>
              <div className="workbench-search-mode" role="group" aria-label={t("searchFiles")}>
                <button
                  type="button"
                  aria-pressed={searchMode === "files"}
                  data-ui-explorer-search-mode="files"
                  onClick={() => setSearchMode("files")}
                >
                  {t("searchModeFiles")}
                </button>
                <button
                  type="button"
                  aria-pressed={searchMode === "text"}
                  data-ui-explorer-search-mode="text"
                  onClick={() => setSearchMode("text")}
                >
                  {t("searchModeText")}
                </button>
              </div>
            </div>
            {searchQuery.trim().length > 0 ? (
              searchMode === "text" ? (
                searching && !contentSearchResult ? (
                  <p className="workbench-files-empty" role="status">…</p>
                ) : !contentSearchResult || contentSearchResult.matches.length === 0 ? (
                  <p className="workbench-files-empty">{t("noMatchingText")}</p>
                ) : (
                  contentSearchResult.matches.map((match) => {
                    const hitKey = `${match.path}:${match.line}:${match.column}`;
                    return (
                      <div key={hitKey} className="workbench-grep-row">
                        <button
                          type="button"
                          className="workbench-tree-row workbench-search-hit"
                          data-active={selectedFile === match.path || undefined}
                          data-ui-explorer-grep-hit={`${match.path}:${match.line}`}
                          onClick={() => void openRequestedFile(match.path)}
                        >
                          <span className="workbench-grep-hit-head" title={`${match.path}:${match.line}`}>
                            <span className="workbench-tree-name">{match.path}</span>
                            <small>:{match.line}</small>
                          </span>
                          <span className="workbench-grep-preview" title={match.preview}>
                            {match.preview}
                          </span>
                        </button>
                        <button
                          type="button"
                          className="workbench-git-mini-btn"
                          data-ui-explorer-grep-mention={`${match.path}:${match.line}`}
                          aria-label={t("mentionLine", { path: match.path, line: match.line })}
                          title={t("mentionLine", { path: match.path, line: match.line })}
                          onClick={() => onAdopt(formatContentMatchMention(match))}
                        >
                          <AtSign size={12} aria-hidden="true" />
                        </button>
                      </div>
                    );
                  })
                )
              ) : searching && !searchResult ? (
                <p className="workbench-files-empty" role="status">…</p>
              ) : !searchResult || searchResult.matches.length === 0 ? (
                <p className="workbench-files-empty">{t("noMatchingFiles")}</p>
              ) : (
                searchResult.matches.map((entry) => (
                  <button
                    key={entry.relativePath}
                    type="button"
                    className="workbench-tree-row workbench-search-hit"
                    data-active={selectedFile === entry.relativePath || undefined}
                    data-ui-explorer-search-hit={entry.relativePath}
                    onClick={() => void loadFile(entry.relativePath)}
                  >
                    <span className="workbench-tree-name">{entry.name}</span>
                    <span className="workbench-search-hit-path" title={entry.relativePath}>
                      {entry.relativePath}
                    </span>
                  </button>
                ))
              )
            ) : (
              renderTree("", 0)
            )}
          </div>
          <div className="workbench-files-viewer">
            {loadingFile ? (
              <p className="workbench-files-empty" role="status">…</p>
            ) : !preview ? (
              <p className="workbench-files-empty">{t("selectFileHint")}</p>
            ) : (
              <>
                <div className="workbench-files-meta">
                  <span title={preview.relativePath}>{preview.relativePath}</span>
                  <div className="workbench-files-actions">
                    {selectedSnippet ? (
                      <button
                        type="button"
                        className="workbench-selection-mention"
                        data-ui-files-mention-selection
                        onClick={() => {
                          onAdopt(formatLineRangeMention(preview, selectedSnippet));
                          setSelectedSnippet(undefined);
                          window.getSelection()?.removeAllRanges();
                        }}
                      >
                        <AtSign size={12} aria-hidden="true" />
                        <span>
                          {t("mentionSelection", {
                            lines: formatLineRangeLabel(
                              selectedSnippet.startLine,
                              selectedSnippet.endLine,
                            ),
                          })}
                        </span>
                      </button>
                    ) : null}
                    <small>{formatSize(preview.sizeBytes)}</small>
                    <button
                      type="button"
                      className="workbench-files-meta-btn"
                      data-ui-files-mention
                      aria-label={t("mentionInChat")}
                      title={t("mentionInChat")}
                      onClick={() => onAdopt(`@${preview.relativePath} `)}
                    >
                      <AtSign size={13} aria-hidden="true" />
                    </button>
                    <button
                      type="button"
                      className="workbench-files-meta-btn"
                      data-ui-files-copy-path
                      data-copied={copiedPath === preview.relativePath || undefined}
                      aria-label={copiedPath === preview.relativePath ? t("pathCopied") : t("copyPath")}
                      title={copiedPath === preview.relativePath ? t("pathCopied") : t("copyPath")}
                      onClick={() => copyRelativePath(preview.relativePath)}
                    >
                      {copiedPath === preview.relativePath ? (
                        <Check size={13} aria-hidden="true" />
                      ) : (
                        <Copy size={13} aria-hidden="true" />
                      )}
                    </button>
                    <button
                      type="button"
                      className="workbench-files-meta-btn"
                      data-ui-files-reveal
                      aria-label={t("revealInFinder")}
                      title={t("revealInFinder")}
                      onClick={() => revealPath(preview.relativePath)}
                    >
                      <ExternalLink size={13} aria-hidden="true" />
                    </button>
                  </div>
                </div>
                {preview.truncated ? <p className="workbench-files-note">{t("truncatedPreview")}</p> : null}
                {preview.binary ? (
                  <p className="workbench-files-empty">{t("binaryFile", { size: formatSize(preview.sizeBytes) })}</p>
                ) : (
                  <div
                    ref={codeContainerRef}
                    className="workbench-files-code"
                    onMouseUp={updateCodeSelection}
                    onKeyUp={updateCodeSelection}
                  >
                    <MarkdownCodeBlock language={preview.language} source={preview.content} index={`file:${preview.relativePath}`} />
                  </div>
                )}
              </>
            )}
          </div>
        </div>
      ) : (
        <div className="workbench-files-split">
          <div className="workbench-files-sidebar">
            {!gitStatus?.isGitRepo ? (
              <p className="workbench-files-empty">{t("noGitRepo")}</p>
            ) : (
              <>
                {gitStatus.branch ? (
                  <div className="workbench-git-branch">
                    <GitPullRequest size={13} aria-hidden="true" />
                    <span>{gitStatus.branch}</span>
                    {gitStatus.ahead > 0 ? <small>↑{gitStatus.ahead}</small> : null}
                    {gitStatus.behind > 0 ? <small>↓{gitStatus.behind}</small> : null}
                  </div>
                ) : null}
                {commitResult ? (
                  <p className="workbench-git-notice" role="status" data-ui-git-commit-success>
                    {t("commitSuccess", { hash: commitResult.hash })}
                  </p>
                ) : null}
                {commitError ? (
                  <p className="workbench-git-error" role="alert" data-ui-git-commit-error>
                    {t("commitFailed", { message: commitError })}
                  </p>
                ) : null}
                {stagedEntries.length > 0 ? (
                  <form
                    className="workbench-git-commit-box"
                    onSubmit={(event) => {
                      event.preventDefault();
                      void submitCommit();
                    }}
                  >
                    <textarea
                      rows={2}
                      value={commitMessage}
                      onChange={(event) => setCommitMessage(event.target.value)}
                      onKeyDown={(event) => {
                        if ((event.metaKey || event.ctrlKey) && event.key === "Enter") {
                          event.preventDefault();
                          void submitCommit();
                        }
                      }}
                      placeholder={t("commitPlaceholder")}
                      aria-label={t("commitPlaceholder")}
                      maxLength={4096}
                      disabled={gitBusy}
                      data-ui-git-commit-message
                    />
                    <button
                      type="submit"
                      className="workbench-git-commit-btn"
                      data-ui-git-commit-submit
                      disabled={gitBusy || commitMessage.trim().length === 0}
                    >
                      <Check size={13} aria-hidden="true" />
                      <span>{gitBusy ? t("committing") : t("commitStaged")}</span>
                    </button>
                  </form>
                ) : null}
                {gitStatus.entries.length === 0 ? (
                  <p className="workbench-files-empty">{t("cleanWorkingTree")}</p>
                ) : (
                  <>
                    <div className="workbench-git-actions">
                      <button
                        type="button"
                        className="workbench-git-action"
                        data-ui-git-review
                        onClick={() =>
                          onAdopt(
                            formatGitActionPrompt(
                              t("reviewChangesPrompt"),
                              gitStatus.entries,
                              gitDiff,
                            ),
                          )
                        }
                      >
                        <Sparkles size={12} aria-hidden="true" />
                        <span>{t("reviewChanges")}</span>
                      </button>
                      <button
                        type="button"
                        className="workbench-git-action"
                        data-ui-git-commit
                        onClick={() =>
                          onAdopt(
                            formatGitActionPrompt(
                              t("draftCommitPrompt"),
                              gitStatus.entries,
                              gitDiff,
                            ),
                          )
                        }
                      >
                        <GitPullRequest size={12} aria-hidden="true" />
                        <span>{t("draftCommit")}</span>
                      </button>
                    </div>
                    {stagedEntries.length > 0 ? (
                      <section className="workbench-git-group" data-ui-git-group="staged">
                        <div className="workbench-git-group-head">
                          <span>{t("stagedChanges", { count: stagedEntries.length })}</span>
                          <button
                            type="button"
                            className="workbench-git-mini-btn"
                            data-ui-git-unstage-all
                            disabled={gitBusy}
                            aria-label={t("unstageAll")}
                            title={t("unstageAll")}
                            onClick={() => void mutateGitStaging("files-git-unstage")}
                          >
                            <Minus size={12} aria-hidden="true" />
                          </button>
                        </div>
                        {stagedEntries.map((entry) => {
                          const active = selectedGit?.path === entry.path && selectedGit.staged;
                          const badge = entry.indexStatus.trim() || "M";
                          return (
                            <div key={`staged:${entry.path}`} className="workbench-git-row">
                              <button
                                type="button"
                                className="workbench-tree-row"
                                data-active={active || undefined}
                                data-ui-git-entry={entry.path}
                                data-ui-git-staged="true"
                                onClick={() =>
                                  void loadDiff({
                                    path: entry.path,
                                    staged: true,
                                    untracked: false,
                                  })
                                }
                              >
                                <span className="workbench-git-status" data-status={badge}>
                                  {badge}
                                </span>
                                <span className="workbench-tree-name" title={entry.path}>
                                  {entry.path}
                                </span>
                              </button>
                              <button
                                type="button"
                                className="workbench-git-mini-btn"
                                data-ui-git-unstage={entry.path}
                                disabled={gitBusy}
                                aria-label={t("unstageFile")}
                                title={t("unstageFile")}
                                onClick={() => void mutateGitStaging("files-git-unstage", [entry.path])}
                              >
                                <Minus size={12} aria-hidden="true" />
                              </button>
                            </div>
                          );
                        })}
                      </section>
                    ) : null}
                    {unstagedEntries.length > 0 ? (
                      <section className="workbench-git-group" data-ui-git-group="changes">
                        <div className="workbench-git-group-head">
                          <span>{t("unstagedChanges", { count: unstagedEntries.length })}</span>
                          <button
                            type="button"
                            className="workbench-git-mini-btn"
                            data-ui-git-stage-all
                            disabled={gitBusy}
                            aria-label={t("stageAll")}
                            title={t("stageAll")}
                            onClick={() => void mutateGitStaging("files-git-stage")}
                          >
                            <Plus size={12} aria-hidden="true" />
                          </button>
                        </div>
                        {unstagedEntries.map((entry) => {
                          const active = selectedGit?.path === entry.path && !selectedGit.staged;
                          const badge = entry.untracked ? "?" : (entry.workTreeStatus.trim() || "M");
                          const confirmingDiscard = pendingDiscardPath === entry.path;
                          return (
                            <div key={`changes:${entry.path}`} className="workbench-git-row">
                              <button
                                type="button"
                                className="workbench-tree-row"
                                data-active={active || undefined}
                                data-ui-git-entry={entry.path}
                                onClick={() =>
                                  void loadDiff({
                                    path: entry.path,
                                    staged: false,
                                    untracked: entry.untracked,
                                  })
                                }
                              >
                                <span className="workbench-git-status" data-status={badge}>
                                  {badge}
                                </span>
                                <span className="workbench-tree-name" title={entry.path}>
                                  {entry.path}
                                </span>
                              </button>
                              {confirmingDiscard ? (
                                <span className="workbench-git-discard-confirm">
                                  <button
                                    type="button"
                                    className="workbench-git-discard-btn"
                                    data-ui-git-discard-confirm={entry.path}
                                    disabled={gitBusy}
                                    onClick={() => void discardGitPath(entry.path)}
                                  >
                                    {t("confirmDiscardFile")}
                                  </button>
                                  <button
                                    type="button"
                                    className="workbench-git-mini-btn"
                                    data-ui-git-discard-cancel={entry.path}
                                    disabled={gitBusy}
                                    aria-label={t("cancelDiscard")}
                                    title={t("cancelDiscard")}
                                    onClick={() => setPendingDiscardPath(undefined)}
                                  >
                                    <X size={12} aria-hidden="true" />
                                  </button>
                                </span>
                              ) : (
                                <>
                                  {!entry.untracked ? (
                                    <button
                                      type="button"
                                      className="workbench-git-mini-btn"
                                      data-ui-git-discard={entry.path}
                                      disabled={gitBusy}
                                      aria-label={t("discardFile")}
                                      title={t("discardFile")}
                                      onClick={() => setPendingDiscardPath(entry.path)}
                                    >
                                      <RotateCcw size={12} aria-hidden="true" />
                                    </button>
                                  ) : null}
                                  <button
                                    type="button"
                                    className="workbench-git-mini-btn"
                                    data-ui-git-stage={entry.path}
                                    disabled={gitBusy}
                                    aria-label={t("stageFile")}
                                    title={t("stageFile")}
                                    onClick={() => void mutateGitStaging("files-git-stage", [entry.path])}
                                  >
                                    <Plus size={12} aria-hidden="true" />
                                  </button>
                                </>
                              )}
                            </div>
                          );
                        })}
                      </section>
                    ) : null}
                  </>
                )}
              </>
            )}
          </div>
          <div className="workbench-files-viewer">
            {loadingDiff ? (
              <p className="workbench-files-empty" role="status">…</p>
            ) : !gitDiff ? (
              <p className="workbench-files-empty">{t("selectFileHint")}</p>
            ) : (
              <>
                <div className="workbench-files-meta">
                  <span title={gitDiff.relativePath}>{gitDiff.relativePath}</span>
                  <div className="workbench-files-actions">
                    {selectedGit && !selectedGit.untracked ? (
                      <div className="workbench-files-modes">
                        <button
                          type="button"
                          aria-selected={!gitDiff.staged}
                          onClick={() => void loadDiff({ ...selectedGit, staged: false })}
                        >
                          {t("unstaged")}
                        </button>
                        <button
                          type="button"
                          aria-selected={gitDiff.staged}
                          onClick={() => void loadDiff({ ...selectedGit, staged: true })}
                        >
                          {t("staged")}
                        </button>
                      </div>
                    ) : null}
                    <button
                      type="button"
                      className="workbench-files-meta-btn"
                      data-ui-files-mention
                      aria-label={t("mentionInChat")}
                      title={t("mentionInChat")}
                      onClick={() => onAdopt(`@${gitDiff.relativePath} `)}
                    >
                      <AtSign size={13} aria-hidden="true" />
                    </button>
                    <button
                      type="button"
                      className="workbench-files-meta-btn"
                      data-ui-files-reveal
                      aria-label={t("revealInFinder")}
                      title={t("revealInFinder")}
                      onClick={() => revealPath(gitDiff.relativePath)}
                    >
                      <ExternalLink size={13} aria-hidden="true" />
                    </button>
                  </div>
                </div>
                {gitDiff.empty ? (
                  <p className="workbench-files-empty">{t("diffEmpty")}</p>
                ) : gitDiff.beforeText !== undefined || gitDiff.afterText !== undefined ? (
                  <div className="workbench-git-diff-rich" data-ui-git-diff>
                    <FileDiffView
                      path={gitDiff.relativePath}
                      allowWorkbenchOpen={false}
                      before={{ text: gitDiff.beforeText ?? "", truncated: gitDiff.beforeTruncated === true }}
                      after={{ text: gitDiff.afterText ?? "", truncated: gitDiff.afterTruncated === true }}
                    />
                  </div>
                ) : (
                  <pre className="workbench-git-diff" data-ui-git-diff>
                    {gitDiff.diff.split(/\r?\n/u).map((line, index) => {
                      const kind =
                        line.startsWith("+++") || line.startsWith("---")
                          ? "meta"
                          : line.startsWith("@@")
                            ? "hunk"
                            : line.startsWith("+")
                              ? "add"
                              : line.startsWith("-")
                                ? "del"
                                : "ctx";
                      return (
                        <div key={index} className="workbench-git-diff-line" data-kind={kind}>
                          {line || " "}
                        </div>
                      );
                    })}
                  </pre>
                )}
              </>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
