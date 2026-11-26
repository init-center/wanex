import conversationStyles from "./styles.module.css";
import activityStyles from "./activity.module.css";
import type { ReactNode } from "react";
import type { ConversationHistoryRow } from "../../application/model.js";
import { cx } from "../cx.js";
import { useAppTranslation } from "../../i18n/provider.js";
import { ContentCopyButton } from "./content-copy.js";
export { ConversationRichText } from "./markdown.js";

export function projectMessageClipboardText(
  row: ConversationHistoryRow,
): string | undefined {
  if (
    (row.role !== "user" && row.role !== "assistant") ||
    (row.status !== "completed" && row.status !== "succeeded" &&
      !(row.role === "assistant" && row.status === "partial"))
  ) return undefined;
  const textParts = row.parts.flatMap((part) =>
    part.type === "text" ? [part.text] : []
  );
  if (textParts.length === 0) return undefined;
  const text = textParts.join("\n\n");
  return text.length === 0 ? undefined : text;
}

export function MessageCopyAction({ rowId, text, successMessage }: {
  readonly rowId: string;
  readonly text: string;
  readonly successMessage?: string | false;
}): ReactNode {
  const { t } = useAppTranslation("common");
  return (
    <ContentCopyButton
      kind="message"
      label={t("copyMessage")}
      getText={() => text}
      qaValue={rowId}
      {...(successMessage === undefined ? {} : { successMessage })}
    />
  );
}

export function CapturedCode({ text, label, copyText = text }: { readonly text: string; readonly label: string; readonly copyText?: string }): ReactNode {
  return <pre className={cx(conversationStyles["code-block"], activityStyles["operation-code"])}><code>{text}</code><ContentCopyButton kind="code" label={label} getText={() => copyText} qaValue="operation" /></pre>;
}
