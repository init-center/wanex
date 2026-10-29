import { cx } from "../cx.js";
import conversationStyles from "./styles.module.css";
import { Check, Copy, LoaderCircle } from "../icons/index.js";
import type { ReactNode } from "react";
import type { TFunction } from "i18next";
import { useClipboardWriter, type ClipboardWriteState } from "../shared/clipboard.js";
import { useAppTranslation } from "../../i18n/provider.js";

export function ContentCopyButton({ kind, label, getText, qaValue }: {
  readonly kind: "code" | "message";
  readonly label: string;
  readonly getText: () => string;
  readonly qaValue: string;
}): ReactNode {
  const clipboard = useClipboardWriter();
  const { t } = useAppTranslation("common");
  const presentation = copyPresentation(label, clipboard.state, t);
  return <>
    <button
      type="button"
      className={cx(conversationStyles["copy-action"], conversationStyles[`is-${kind}`])}
      data-ui-copy-state={clipboard.state}
      {...(kind === "code"
        ? { "data-ui-copy-code": qaValue }
        : { "data-ui-copy-message": qaValue })}
      disabled={clipboard.state === "pending"}
      aria-label={presentation.accessibleLabel}
      title={presentation.title}
      onClick={() => void clipboard.write(getText())}
    >
      <CopyStateIcon state={clipboard.state} />
    </button>
    {presentation.announcement === "" ? null : <span className={conversationStyles["copy-feedback"]} data-tone={clipboard.state} role="status" aria-live="polite" aria-atomic="true">
      {presentation.announcement}
    </span>}
  </>;
}

function CopyStateIcon({ state }: { readonly state: ClipboardWriteState }): ReactNode {
  switch (state) {
    case "idle":
      return <Copy size={14} aria-hidden="true" />;
    case "pending":
      return <LoaderCircle size={14} className={conversationStyles["is-running"]} aria-hidden="true" />;
    case "succeeded":
      return <Check size={14} aria-hidden="true" />;
    case "failed":
      return <Copy size={14} aria-hidden="true" />;
  }
}

function copyPresentation(
  label: string,
  state: ClipboardWriteState,
  t: TFunction<"common">,
): {
  readonly accessibleLabel: string;
  readonly announcement: string;
  readonly title: string;
} {
  switch (state) {
    case "idle":
      return { accessibleLabel: label, announcement: "", title: label };
    case "pending":
      return {
        accessibleLabel: t("copying"),
        announcement: t("copying"),
        title: t("copying"),
      };
    case "succeeded":
      return {
        accessibleLabel: t("copied"),
        announcement: t("copied"),
        title: t("copied"),
      };
    case "failed":
      return {
        accessibleLabel: t("copyFailed"),
        announcement: t("copyFailed"),
        title: t("copyFailed"),
      };
  }
}
