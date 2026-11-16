import { cx } from "../cx.js";
import conversationStyles from "./styles.module.css";
import copyStyles from "./copy.module.css";
import { CopyToast } from "./copy-toast.js";
import { Check, Copy, LoaderCircle } from "../icons/index.js";
import { useRef, type ReactNode } from "react";
import type { TFunction } from "i18next";
import { useClipboardWriter, type ClipboardWriteState } from "../shared/clipboard.js";
import { useAppTranslation } from "../../i18n/provider.js";

export function ContentCopyButton({ kind, label, getText, qaValue, successMessage }: {
  readonly kind: "code" | "message";
  readonly successMessage?: string | false;
  readonly label: string;
  readonly getText: () => string;
  readonly qaValue: string;
}): ReactNode {
  const clipboard = useClipboardWriter(1490);
  const button = useRef<HTMLButtonElement>(null);
  const restored = useRef(false);
  if (clipboard.state === "succeeded") restored.current = true;
  const { t } = useAppTranslation("common");
  const presentation = copyPresentation(label, clipboard.state, t);
  return <>
    <button
      ref={button}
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
      <span className={copyStyles.icon} data-state={clipboard.state} data-restored={restored.current || undefined}>
        <span className={copyStyles.original}><CopyOriginalIcon state={clipboard.state} /></span>
        <Check className={copyStyles.check} size={14} aria-hidden="true" />
      </span>
    </button>
    <CopyToast state={clipboard.state} anchor={button} {...(successMessage === undefined ? {} : { successMessage })}/>
  </>;
}

function CopyOriginalIcon({ state }: { readonly state: ClipboardWriteState }): ReactNode {
  return state === "pending"
    ? <LoaderCircle size={14} className={conversationStyles["is-running"]} aria-hidden="true" />
    : <Copy size={14} aria-hidden="true" />;
}

function copyPresentation(
  label: string,
  state: ClipboardWriteState,
  t: TFunction<"common">,
): {
  readonly accessibleLabel: string;
  readonly title: string;
} {
  switch (state) {
    case "idle":
      return { accessibleLabel: label, title: label };
    case "pending":
      return {
        accessibleLabel: t("copying"),
        title: t("copying"),
      };
    case "succeeded":
      return {
        accessibleLabel: t("copied"),
        title: t("copied"),
      };
    case "failed":
      return {
        accessibleLabel: t("copyFailed"),
        title: t("copyFailed"),
      };
  }
}
