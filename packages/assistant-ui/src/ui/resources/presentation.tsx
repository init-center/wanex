import { isA2uiMediaType, isMcpAppMediaType } from "@wanex/assistant/ui-cards";
import type { ResourcePresentation } from "./card.js";
import { useAppTranslation } from "../../i18n/provider.js";
import styles from "./reader.module.css";
export function resourceFormat(resource: Pick<ResourcePresentation, "mediaType">): "markdown" | "web" | "image" | "audio" | "video" | "pdf" | "text" | "card" | "file" {
  if (isA2uiMediaType(resource.mediaType) || isMcpAppMediaType(resource.mediaType)) return "card";
  const media = resource.mediaType?.split(";", 1)[0]?.toLowerCase();
  if (media === "text/markdown") return "markdown";
  if (media === "text/html") return "web";
  if (media === "application/pdf") return "pdf";
  if (media?.startsWith("image/")) return "image";
  if (media?.startsWith("audio/")) return "audio";
  if (media?.startsWith("video/")) return "video";
  return media?.startsWith("text/") || media === "application/json" ? "text" : "file";
}
export function FilePaper({ resource }: { readonly resource: Pick<ResourcePresentation, "mediaType"> }) {
  const kind = resourceFormat(resource);
  const { t } = useAppTranslation("resources");
  return <span className={styles.paper} data-kind={kind} aria-hidden="true"><i/><i/><i/><b>{t(`formatMark.${kind}`)}</b></span>;
}
