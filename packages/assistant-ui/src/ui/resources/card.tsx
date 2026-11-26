import { isA2uiMediaType, isHtmlArtifactResource, isMcpAppMediaType } from "@wanex/assistant/ui-cards";
import { A2uiCard } from "../cards/a2ui-card.js";
import { HtmlArtifactCard } from "../cards/html-artifact-card.js";
import { McpAppCard } from "../cards/mcp-app-card.js";
import { FilePaper, resourceFormat } from "./presentation.js";
import { resourceResultKey, useOpenResult } from "./results.js";
import { canReadText } from "./text.js";
import resourcesStyles from "./styles.module.css";
import { useAppTranslation } from "../../i18n/provider.js";
import {
  Eye,
  AudioLines,
  File,
  FileCode,
  FileImage,
  FileText,
  FileVideo,
  Globe2,
  ScrollText,
  SquareCode,
} from "../icons/index.js";
import type { ReactNode } from "react";
import type { ConversationHistoryRow } from "../../application/model.js";
import type { Client } from "../../client/contracts.js";
import { ResourceMediaPlayback } from "./media.js";
import { ResourceImagePreview } from "./preview.js";
import type { AppLocale } from "@wanex/assistant/localization";

type ConversationResourcePart = Extract<
  ConversationHistoryRow["parts"][number],
  { readonly type: "resource" }
>;

export type ResourcePresentation = Pick<
  ConversationResourcePart,
  "resourceId" | "sha256" | "sizeBytes" | "kind" | "mediaType" | "label"
>;

export function ResourceCard({
  client,
  resource,
  label,
  sessionId,
}: {
  readonly client: Client;
  readonly resource: ResourcePresentation;
  readonly label?: string;
  readonly sessionId?: string;
}): ReactNode {
  const { t, i18n } = useAppTranslation("controls");
  const openResult = useOpenResult();
  const { t: resourceT } = useAppTranslation("resources");
  const resourceLabel = label ?? resource.label ?? t(`resourceKind.${resource.kind}`);
  if (isA2uiMediaType(resource.mediaType)) {
    return (
      <A2uiCard
        client={client}
        resource={resource}
        {...(sessionId === undefined ? {} : { sessionId })}
      />
    );
  }
  if (isMcpAppMediaType(resource.mediaType)) {
    return (
      <McpAppCard
        client={client}
        resource={resource}
        {...(sessionId === undefined ? {} : { sessionId })}
      />
    );
  }
  if (isHtmlArtifactResource(resource)) {
    return (
      <HtmlArtifactCard
        client={client}
        resource={resource}
        {...(sessionId === undefined ? {} : { sessionId })}
      />
    );
  }
  const previewable = resource.kind === "image";
  const playable = resource.kind === "audio" || resource.kind === "video";

  if (resource.label && openResult && sessionId && canReadText(resource)) {
    return <button type="button" className={`${resourcesStyles.resource} ${resourcesStyles["delivered-file"]}`}
      data-ui-resource={resource.resourceId} data-ui-resource-kind={resource.kind} data-ui-resource-sha256={resource.sha256} data-ui-resource-size={resource.sizeBytes} data-ui-resource-media-type={resource.mediaType} data-ui-delivered-file
      aria-label={resourceLabel} title={resourceLabel}
      onClick={() => openResult(resourceResultKey(sessionId, resource))}>
      <FilePaper resource={resource}/>
      <span className={resourcesStyles["resource-copy"]}><strong>{resourceLabel}</strong><small>{resourceT(`format.${resourceFormat(resource)}`)} · {formatResourceSize(resource.sizeBytes, i18n.language === "zh-CN" ? "zh-CN" : "en")}</small></span>
      <Eye size={16} aria-hidden="true" />
    </button>;
  }

  return (
    <div
      className={resourcesStyles["resource-block"]}
      data-ui-resource={resource.resourceId}
      data-ui-resource-kind={resource.kind}
      data-ui-resource-media-type={resource.mediaType ?? ""}
      data-ui-resource-sha256={resource.sha256}
      data-ui-resource-size={resource.sizeBytes}
    >
      {previewable ? (
        <ResourceImagePreview
          client={client}
          resourceId={resource.resourceId}
          sha256={resource.sha256}
          label={resourceLabel}
          {...(sessionId === undefined ? {} : { sessionId })}
        />
      ) : null}
      {playable ? (
        <ResourceMediaPlayback
          client={client}
          resourceId={resource.resourceId}
          sha256={resource.sha256}
          kind={resource.kind}
          label={resourceLabel}
          {...(sessionId === undefined ? {} : { sessionId })}
        />
      ) : null}
      {previewable || resource.kind === "audio" ? null : <div className={resourcesStyles["resource"]} data-ui-resource-presentation={resource.kind}>
        <span className={resourcesStyles["resource-kind-icon"]} data-ui-resource-icon aria-hidden="true">
          <ResourceKindIcon kind={resource.kind} />
        </span>
        <span className={resourcesStyles["resource-copy"]}>
          <strong>{resourceLabel}</strong>
          <small>{resourceT(`format.${resourceFormat(resource)}`)} · {formatResourceSize(resource.sizeBytes, i18n.language === "zh-CN" ? "zh-CN" : "en")}</small>
        </span>
        {!previewable && !playable && openResult && sessionId && canReadText(resource) ? (
          <button type="button" className={resourcesStyles["resource-open"]} onClick={() => openResult(resourceResultKey(sessionId, resource))}>{resourceT("openResult")}</button>
        ) : previewable || playable ? null : (
          <span className={resourcesStyles["resource-availability"]}>{t("noPreview")}</span>
        )}
      </div>}
    </div>
  );
}

export function formatResourceSize(size: number, locale: AppLocale = "en"): string {
  const decimals = size < 1_024 ? 0 : 1;
  const number = new Intl.NumberFormat(locale, { minimumFractionDigits: decimals, maximumFractionDigits: decimals, useGrouping: false });
  if (size < 1_024) return `${number.format(size)} B`;
  if (size < 1_048_576) return `${number.format(size / 1_024)} KB`;
  return `${number.format(size / 1_048_576)} MB`;
}

function ResourceKindIcon({ kind }: { readonly kind: ResourcePresentation["kind"] }): ReactNode {
  switch (kind) {
    case "image":
      return <FileImage size={15} />;
    case "video":
      return <FileVideo size={15} />;
    case "audio":
      return <AudioLines size={15} />;
    case "document":
      return <FileText size={15} />;
    case "artifact":
      return <FileCode size={15} />;
    case "log":
      return <ScrollText size={15} />;
    case "patch":
      return <SquareCode size={15} />;
    case "url":
      return <Globe2 size={15} />;
    case "file":
      return <File size={15} />;
  }
}
