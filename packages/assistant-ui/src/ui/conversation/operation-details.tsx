import activityStyles from "./activity.module.css";
import conversationStyles from "./styles.module.css";
import sharedStyles from "../shared/styles.module.css";
import { createContext, useContext, useEffect, useRef, useState, type ReactNode } from "react";
import { CircleAlert, ExternalLink, Folder, FileText, LoaderCircle, RotateCcw } from "../icons/index.js";
import { isOperationDetailReadModel } from "@wanex/assistant/surface";
import type { OperationDetailBlock, OperationDetailReadModel, OperationDetailBlockMessage } from "@wanex/assistant";
import type { Client } from "../../client/contracts.js";
import type { ConversationToolPart } from "./tool-activity.js";
import { CapturedCode } from "./content.js";
import { FileDiffView } from "./file-diff.js";
import { ResourceImagePreview } from "../resources/preview.js";
import { operationNotices } from "./operation-notices.js";
import { useAppTranslation } from "../../i18n/provider.js";
import type { Snapshot } from "../../application/model.js";

export const OperationDetailContext = createContext<{ readonly client: Client; readonly sessionId: string | undefined; readonly accessKey: string; readonly onSnapshot?: (snapshot: Snapshot) => void } | undefined>(undefined);

export function useOperationAccessKey(sessionId: string | undefined, folders: Snapshot["workspaceFolders"]): string {
  const value = folders.ok ? folders.value : undefined;
  const grants = new Map(value?.folders.map(folder => [folder.grantId, folder.access]));
  const permissions = JSON.stringify(value?.permissions ?? null);
  const available = value?.available === true;
  const [state, setState] = useState(() => ({ sessionId, grants, permissions, available, revision: 0 }));
  const changed =
    state.sessionId !== sessionId ||
    state.available !== available ||
    state.permissions !== permissions ||
    [...state.grants].some(([id, access]) => grants.get(id) !== access);
  const grantsChanged =
    changed ||
    state.grants.size !== grants.size ||
    [...grants].some(([id, access]) => state.grants.get(id) !== access);
  if (grantsChanged) {
    const nextRevision = state.revision + Number(changed);
    setState({ sessionId, grants, permissions, available, revision: nextRevision });
    return String(nextRevision);
  }
  return String(state.revision);
}

export function OperationDetails({ tool, active, presented = active, prefetch = false }: { readonly tool: ConversationToolPart; readonly active: boolean; readonly presented?: boolean; readonly prefetch?: boolean }): ReactNode {
  const { t } = useAppTranslation("operations");
  const context = useContext(OperationDetailContext);
  const [attempt, setAttempt] = useState(0);
  const [result, setResult] = useState<{ key: string; client: Client; value?: OperationDetailReadModel; failed?: boolean }>();
  const [showLoading, setShowLoading] = useState(false);
  // Semantic evidence is language-independent. Losing protected metadata must
  // invalidate a cached body even when the folder snapshot has not changed.
  const signature = JSON.stringify([tool.state, tool.presentation, tool.activityMessages]);
  const key = JSON.stringify([context?.sessionId, context?.accessKey, tool.detailRef, signature, attempt]);
  const requestEnabled = active || prefetch;
  const current = result?.key === key && result.client === context?.client ? result : undefined;
  useEffect(() => {
    if (!requestEnabled || current !== undefined || context?.sessionId === undefined || tool.detailRef === undefined) return;
    let live = true;
    setResult(undefined);
    const detailRef = tool.detailRef;
    void context.client.dispatchAction({ type: "read-operation-detail", input: { sessionId: context.sessionId, detailRef } }).then(response => {
      if (!live) return;
      const detail = response.output?.kind === "web.operation-detail" ? response.output.result : undefined;
      setResult(response.ok && isOperationDetailReadModel(detail) && detail.detailRef === detailRef ? { key, client: context.client, value: detail } : { key, client: context.client, failed: true });
    }).catch(() => { if (live) setResult({ key, client: context.client, failed: true }); });
    return () => { live = false; };
  }, [requestEnabled, current, context?.client, context?.sessionId, context?.accessKey, tool.detailRef, signature, attempt, key]);
  useEffect(() => {
    if (!active || current !== undefined) {
      setShowLoading(false);
      return;
    }
    const timer = setTimeout(() => setShowLoading(true), 150);
    return () => clearTimeout(timer);
  }, [active, current, key]);
  // A closing panel may finish displaying an already admitted body. It never
  // enables a read, and a changed access key still removes that body immediately.
  if ((!active && (!presented || current === undefined)) || context?.sessionId === undefined) return null;
  const blocks = current?.value?.blocks ?? [];
  const visibleBlocks = blocks.map((block, index) => ({ block, index })).filter(({ block }) =>
    !(block.type === "notice" && block.code === "command_failed" && blocks.some(value => value.type === "command" && value.exitCode !== undefined && value.exitCode !== 0)),
  ).sort((a, b) => Number(b.block.type === "notice") - Number(a.block.type === "notice"));
  return <div className={activityStyles["operation-detail"]} data-ui-operation-detail={current?.failed ? "failed" : current?.value === undefined ? "loading" : "ready"}>
    {current?.failed ? <div className={activityStyles["operation-detail-error"]} role="alert"><CircleAlert size={14} /><span>{t("loadFailed")}</span><button type="button" title={t("retryLoading")} aria-label={t("retryLoading")} onClick={() => setAttempt(n => n + 1)}><RotateCcw size={14} /></button></div>
      : current?.value === undefined ? showLoading ? <span role="status"><LoaderCircle size={14} className={conversationStyles["is-running"]} /> {t("loading")}</span> : <span className={sharedStyles["sr-only"]} role="status">{t("loading")}</span>
      : current.value.blocks.length === 0 ? <p className={activityStyles["operation-notice"]}>{t("noAdditionalDetails")}</p>
      : visibleBlocks.map(({ block, index }) => <DetailBlock key={index} block={block} message={current.value?.blockMessages?.find(entry => entry.blockIndex === index)?.code} client={context.client} sessionId={context.sessionId!} />)}
  </div>;
}

function DetailBlock({ block, message, client, sessionId }: { readonly block: OperationDetailBlock; readonly message: OperationDetailBlockMessage["code"] | undefined; readonly client: Client; readonly sessionId: string }): ReactNode {
  const { t, i18n } = useAppTranslation("operations");
  const { t: activityT } = useAppTranslation("activity");
  const title = message === undefined ? undefined : activityT(message);
  switch (block.type) {
    case "saved_memory": return <p className={conversationStyles["step-reason"]}>{block.text}</p>;
    case "text": return <section className={activityStyles["operation-output"]} aria-label={title ?? block.title}><div className={activityStyles["operation-output-title"]}>{title ?? block.title}</div><CapturedCode text={block.text} label={t("copyText")} />{block.truncated ? <p className={activityStyles["operation-notice"]}>{t("previewShortened")}</p> : null}</section>;
    case "command": return <section className={activityStyles["operation-output"]} aria-label={t("commandOutput")}>
      {block.cwd && block.cwd !== "." && message !== "workspace_directory" ? <div className={activityStyles["operation-output-title"]}>{block.cwd}</div> : null}
      <div className={activityStyles["operation-terminal"]}>
        <CapturedCode text={`$ ${block.command}`} copyText={block.command} label={t("copyCommand")} />
        {block.stdout !== undefined || block.stderr !== undefined ? <>
          {block.stdout ? <div role="region" aria-label={t("stdout")}><CapturedCode text={block.stdout} label={t("copyOutput")} /></div> : null}
          {block.stderr ? <div role="region" aria-label={t("stderr")}><CapturedCode text={block.stderr} label={t("copyOutput")} /></div> : null}
        </> : block.output ? <CapturedCode text={block.output} label={t("copyOutput")} /> : null}
      </div>
      <div className={activityStyles["operation-output-meta"]}>{block.exitCode === undefined ? null : <span data-ui-command-failed={block.exitCode !== 0 || undefined}>{t("exitCode", { code: block.exitCode })}</span>}{block.durationMs === undefined ? null : <span>{t("duration", { seconds: new Intl.NumberFormat(i18n.language, { minimumFractionDigits: 1, maximumFractionDigits: 1, useGrouping: false }).format(block.durationMs / 1000) })}</span>}{block.truncated ? <span>{t("outputTruncated")}</span> : null}</div>
    </section>;
    case "list": return <section aria-label={title ?? block.title}>{block.entries.length === 0 ? <p className={activityStyles["operation-notice"]}>{t("directoryEmpty")}</p> : <ul className={activityStyles["operation-entry-list"]}>{block.entries.map((entry, index) => <li key={`${index}:${entry.name}`}>{entry.kind === "directory" ? <Folder size={14} /> : <FileText size={14} />}<span>{entry.name}</span></li>)}</ul>}{block.truncated ? <p className={activityStyles["operation-notice"]}>{t("entriesTruncated")}</p> : null}</section>;
    case "changes": return <section aria-label={t("changes")}>{block.change.files.map((file, index) => <FileDiffView label={t(`statuses.${block.change.status}`)} key={`${index}:${file.path}`} path={file.path} before={file.before} after={file.after} />)}{block.change.files.length < block.change.totalFileCount ? <p className={activityStyles["operation-notice"]}>{t("filesTruncated")}</p> : null}</section>;
    case "text_edits": return <section aria-label={t("plannedReplacements")}>{block.files.map((file, index) => <FileDiffView label={t("plannedReplacements")} key={`${index}:${file.path}`} path={file.path} before={file.before} after={file.after} />)}{block.files.length < block.totalFileCount ? <p className={activityStyles["operation-notice"]}>{t("previewShortened")}</p> : null}</section>;
    case "change_plan": return <section aria-label={t("plannedChanges")}>{block.files.map((file, index) => <FileDiffView label={t("plannedChanges")} key={`${index}:${file.path}`} path={file.path} before={file.before} after={file.after} />)}{block.files.length < block.totalFileCount ? <p className={activityStyles["operation-notice"]}>{t("previewShortened")}</p> : null}</section>;
    case "folders": return <section aria-label={t("conversationFolders")}>{block.entries.length === 0 ? <p className={activityStyles["operation-notice"]}>{t(block.truncated ? "foldersUnavailable" : "foldersEmpty")}</p> : <ul className={activityStyles["operation-entry-list"]}>{block.entries.map((entry, index) => <li key={`${index}:${entry.name}`}><Folder size={14} /><span>{entry.name}</span></li>)}</ul>}{block.truncated && block.entries.length > 0 ? <p className={activityStyles["operation-notice"]}>{t("foldersTruncated")}</p> : null}</section>;
    case "image": return <OperationImage block={block} label={title ?? block.label} client={client} sessionId={sessionId} />;
    case "preview": return <OperationPreview block={block} client={client} />;
    case "notice": { const notice = operationNotices[block.code]; return <p className={activityStyles["operation-notice"]} data-ui-tone={notice.tone} role={notice.tone === "error" ? "alert" : undefined}>{t(`notices.${block.code}`)}</p>; }
  }
}

function OperationPreview({ block, client }: { readonly block: Extract<OperationDetailBlock, { type: "preview" }>; readonly client: Client }): ReactNode {
  const { t, i18n } = useAppTranslation("operations");
  const [error, setError] = useState(false);
  const open = client.openExternalUrl;
  return <section className={activityStyles["operation-preview"]} aria-label={t("openPreview")} data-ui-workspace-preview={block.id}>
    <div>
      <strong>{t("openPreview")}</strong>
      <code>{block.url}</code>
    </div>
    <p>{t("previewExpires", { time: new Intl.DateTimeFormat(i18n.language, { hour: "2-digit", minute: "2-digit" }).format(block.expiresAt) })}</p>
    {open === undefined ? <p className={activityStyles["operation-notice"]}>{t("previewUnavailable")}</p> : <button type="button" onClick={() => { setError(false); void open.call(client, block.url).catch(() => setError(true)); }}><ExternalLink size={14} /><span>{t("openPreview")}</span></button>}
    {error ? <p className={activityStyles["operation-notice"]} data-ui-tone="error" role="alert">{t("previewUnavailable")}</p> : null}
  </section>;
}

function OperationImage({ block, label, client, sessionId }: { readonly block: Extract<OperationDetailBlock, { type: "image" }>; readonly label: string; readonly client: Client; readonly sessionId: string }): ReactNode {
  return <ResourceImagePreview client={client} sessionId={sessionId} resourceId={block.resourceId} sha256={block.sha256} label={label} />;
}
