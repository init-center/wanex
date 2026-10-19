import { createContext, useContext, useEffect, useRef, useState, type ReactNode } from "react";
import { CircleAlert, Folder, FileText, LoaderCircle, Maximize2, RotateCcw, X } from "lucide-react";
import { isOperationDetailReadModel } from "@wanex/assistant/surface";
import type { OperationDetailBlock, OperationDetailReadModel, OperationDetailBlockMessage } from "@wanex/assistant";
import type { Client } from "../../client/contracts.js";
import type { ConversationToolPart } from "./tool-activity.js";
import { classes } from "../classes.js";
import { CapturedCode } from "./content.js";
import { FileDiffView } from "./workspace-change.js";
import { ResourceImagePreview } from "../resources/preview.js";
import { operationNotices } from "./operation-notices.js";
import { useAppTranslation } from "../../i18n/provider.js";

export const OperationDetailContext = createContext<{ readonly client: Client; readonly sessionId: string | undefined; readonly accessKey: string } | undefined>(undefined);

export function OperationDetails({ tool, active }: { readonly tool: ConversationToolPart; readonly active: boolean }): ReactNode {
  const { t } = useAppTranslation("operations");
  const context = useContext(OperationDetailContext);
  const [attempt, setAttempt] = useState(0);
  const [result, setResult] = useState<{ key: string; client: Client; value?: OperationDetailReadModel; failed?: boolean }>();
  const signature = JSON.stringify([tool.state, tool.presentation]);
  const key = JSON.stringify([context?.sessionId, context?.accessKey, tool.detailRef, signature, active, attempt]);
  useEffect(() => {
    if (!active || context?.sessionId === undefined || tool.detailRef === undefined) return;
    let current = true;
    setResult(undefined);
    const detailRef = tool.detailRef;
    void context.client.dispatchAction({ type: "read-operation-detail", input: { sessionId: context.sessionId, detailRef } }).then(response => {
      if (!current) return;
      const detail = response.output?.kind === "web.operation-detail" ? response.output.result : undefined;
      setResult(response.ok && isOperationDetailReadModel(detail) && detail.detailRef === detailRef ? { key, client: context.client, value: detail } : { key, client: context.client, failed: true });
    }).catch(() => { if (current) setResult({ key, client: context.client, failed: true }); });
    return () => { current = false; };
  }, [context?.client, context?.sessionId, context?.accessKey, tool.detailRef, signature, active, attempt, key]);
  if (!active || context?.sessionId === undefined) return null;
  const current = result?.key === key && result.client === context.client ? result : undefined;
  return <div className={classes("operation-detail")} data-ui-operation-detail={current?.failed ? "failed" : current?.value === undefined ? "loading" : "ready"}>
    {current?.failed ? <div className={classes("operation-detail-error")} role="alert"><CircleAlert size={14} /><span>{t("loadFailed")}</span><button type="button" title={t("retryLoading")} aria-label={t("retryLoading")} onClick={() => setAttempt(n => n + 1)}><RotateCcw size={14} /></button></div>
      : current?.value === undefined ? <span role="status"><LoaderCircle size={14} className={classes("is-running")} /> {t("loading")}</span>
      : current.value.blocks.map((block, index) => <DetailBlock key={index} block={block} message={current.value?.blockMessages?.find(entry => entry.blockIndex === index)?.code} client={context.client} sessionId={context.sessionId!} />)}
  </div>;
}

function DetailBlock({ block, message, client, sessionId }: { readonly block: OperationDetailBlock; readonly message: OperationDetailBlockMessage["code"] | undefined; readonly client: Client; readonly sessionId: string }): ReactNode {
  const { t, i18n } = useAppTranslation("operations");
  const { t: activityT } = useAppTranslation("activity");
  const title = message === undefined ? undefined : activityT(message);
  switch (block.type) {
    case "text": return <section className={classes("operation-output")} aria-label={title ?? block.title}><div className={classes("operation-output-title")}>{title ?? block.title}</div><CapturedCode text={block.text} label={t("copyText")} />{block.truncated ? <p className={classes("operation-notice")}>{t("previewShortened")}</p> : null}</section>;
    case "command": return <section className={classes("operation-output")} aria-label={t("commandOutput")}><div className={classes("operation-output-title")}>{t("command")} <span>{title ?? block.cwd}</span></div><CapturedCode text={`$ ${block.command}\n\n${block.output}`} label={t("copyCommand")} /><div className={classes("operation-output-meta")}>{block.exitCode === undefined ? null : <span>{t("exitCode", { code: block.exitCode })}</span>}{block.durationMs === undefined ? null : <span>{t("duration", { seconds: new Intl.NumberFormat(i18n.language, { minimumFractionDigits: 1, maximumFractionDigits: 1, useGrouping: false }).format(block.durationMs / 1000) })}</span>}{block.truncated ? <span>{t("outputTruncated")}</span> : null}</div></section>;
    case "list": return <section aria-label={title ?? block.title}>{block.entries.length === 0 ? <p className={classes("operation-notice")}>{t("directoryEmpty")}</p> : <ul className={classes("operation-entry-list")}>{block.entries.map((entry, index) => <li key={`${index}:${entry.name}`}>{entry.kind === "directory" ? <Folder size={14} /> : <FileText size={14} />}<span>{entry.name}</span></li>)}</ul>}{block.truncated ? <p className={classes("operation-notice")}>{t("entriesTruncated")}</p> : null}</section>;
    case "changes": return <section aria-label={t("changes")}><div className={classes("operation-output-title")}>{t(block.change.status === "applied" ? "appliedChanges" : "changePreview")}<span>{t(`statuses.${block.change.status}`)}</span></div>{block.change.files.map((file, index) => <FileDiffView key={`${index}:${file.path}`} path={file.path} before={file.before} after={file.after} />)}{block.change.files.length < block.change.totalFileCount ? <p className={classes("operation-notice")}>{t("filesTruncated")}</p> : null}</section>;
    case "folders": return <section aria-label={t("conversationFolders")}>{block.entries.length === 0 ? <p className={classes("operation-notice")}>{t(block.truncated ? "foldersUnavailable" : "foldersEmpty")}</p> : <ul className={classes("operation-entry-list")}>{block.entries.map((entry, index) => <li key={`${index}:${entry.name}`}><Folder size={14} /><span>{entry.name}</span></li>)}</ul>}{block.truncated && block.entries.length > 0 ? <p className={classes("operation-notice")}>{t("foldersTruncated")}</p> : null}</section>;
    case "image": return <OperationImage block={block} label={title ?? block.label} client={client} sessionId={sessionId} />;
    case "notice": { const notice = operationNotices[block.code]; return <p className={classes(`operation-notice is-${notice.tone}`)} role={notice.tone === "error" ? "alert" : undefined}>{t(`notices.${block.code}`)}</p>; }
  }
}

function OperationImage({ block, label, client, sessionId }: { readonly block: Extract<OperationDetailBlock, { type: "image" }>; readonly label: string; readonly client: Client; readonly sessionId: string }): ReactNode {
  const { t } = useAppTranslation("operations");
  const [open, setOpen] = useState(false);
  const dialog = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    if (open) dialog.current?.showModal();
    else dialog.current?.close();
  }, [open]);
  const preview = <ResourceImagePreview client={client} sessionId={sessionId} resourceId={block.resourceId} sha256={block.sha256} label={label} />;
  return <div className={classes("operation-image")} onClick={event => { if (event.target instanceof HTMLImageElement) setOpen(true); }}>{preview}<button type="button" className={classes("operation-image-open")} aria-label={t("enlargeImage", { label })} title={t("enlargeImage", { label })} onClick={() => setOpen(true)}><Maximize2 size={14} /></button>
    <dialog ref={dialog} className={classes("operation-image-dialog")} aria-label={label} onCancel={() => setOpen(false)} onClose={() => setOpen(false)}>
      <button type="button" className={classes("operation-image-close")} aria-label={t("closeImage")} title={t("closeImage")} onClick={() => setOpen(false)}><X size={18} /></button>{open ? preview : null}
    </dialog>
  </div>;
}
