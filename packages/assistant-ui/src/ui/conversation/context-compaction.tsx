import conversationStyles from "./styles.module.css";
import { ListCollapse } from "../icons/index.js";
import { useAppTranslation } from "../../i18n/provider.js";

export function ContextCompaction({ occurredAt }: { readonly occurredAt: number }) {
  const { t, i18n } = useAppTranslation("conversation");
  const date = new Date(occurredAt);
  return <div className={conversationStyles["context-compaction"]} data-ui-context-compaction>
    <span><ListCollapse size={14} aria-hidden="true" />{t("contextCompacted")}
    <time dateTime={date.toISOString()} title={date.toLocaleString(i18n.language)}>{date.toLocaleTimeString(i18n.language, {hour:"2-digit", minute:"2-digit"})}</time></span>
  </div>;
}
