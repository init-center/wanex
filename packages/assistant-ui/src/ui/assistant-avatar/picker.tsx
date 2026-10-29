import * as Dialog from "@radix-ui/react-alert-dialog";
import { useRef, useState, type ReactNode } from "react";
import {
  ASSISTANT_AVATAR_IDS,
  assistantAvatarId,
  type AssistantAvatarId,
} from "@wanex/assistant/assistants";
import { useAppTranslation } from "../../i18n/provider.js";
import { usePortalContainer } from "../primitives/portal.js";
import { Check, Pencil, X } from "../icons/index.js";
import { AssistantAvatar } from "./index.js";
import buttons from "../primitives/styles.module.css";
import shared from "../shared/styles.module.css";
import styles from "./styles.module.css";

export function AssistantAvatarPicker({
  identity,
  avatarId,
  disabled,
  onChange,
}: {
  readonly identity: string;
  readonly avatarId?: AssistantAvatarId | undefined;
  readonly disabled: boolean;
  readonly onChange: (value: AssistantAvatarId) => void;
}): ReactNode {
  const { t } = useAppTranslation("assistants");
  const [open, setOpen] = useState(false);
  const [pending, setPending] = useState(() => assistantAvatarId(identity, avatarId));
  const selected = useRef<HTMLButtonElement>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  return (
    <Dialog.Root
      open={open}
      onOpenChange={(next) => {
        if (next) setPending(assistantAvatarId(identity, avatarId));
        setOpen(next);
      }}
    >
      <Dialog.Trigger
        ref={trigger}
        disabled={disabled}
        className={styles.edit}
        aria-label={t("changeAvatar")}
        title={t("changeAvatar")}
        data-ui-avatar-edit
      >
        <AssistantAvatar identity={identity} avatarId={avatarId} size={64} />
        <span className={styles.editMark} aria-hidden="true">
          <Pencil size={13} />
        </span>
      </Dialog.Trigger>
      <Dialog.Portal container={usePortalContainer()}>
        <Dialog.Overlay className={styles.backdrop} />
        <Dialog.Content
          className={styles.dialog}
          role="dialog"
          aria-describedby={undefined}
          onOpenAutoFocus={(event) => {
            event.preventDefault();
            selected.current?.focus({ preventScroll: true });
          }}
          onCloseAutoFocus={(event) => {
            event.preventDefault();
            if (trigger.current?.isConnected) trigger.current.focus({ preventScroll: true });
          }}
          onEscapeKeyDown={(event) => {
            event.preventDefault();
            event.stopPropagation();
            setOpen(false);
          }}
          data-ui-avatar-picker
          onKeyDown={(event) => {
            if (event.key === "Escape") event.stopPropagation();
          }}
        >
          <header className={styles.heading}>
            <Dialog.Title>{t("chooseAvatar")}</Dialog.Title>
            <Dialog.Cancel className={shared["icon-button"]} aria-label={t("cancel")}>
              <X size={18} />
            </Dialog.Cancel>
          </header>
          <div className={styles.preview}>
            <AssistantAvatar identity={identity} avatarId={pending} size={76} />
            <div>
              <strong>{t(`avatar_${pending}`)}</strong>
              <span>{t(`avatarCaption_${pending}`)}</span>
            </div>
            <div className={styles.samples} aria-hidden="true">
              <AssistantAvatar identity={identity} avatarId={pending} size={24} />
              <AssistantAvatar identity={identity} avatarId={pending} size={32} />
            </div>
          </div>
          <div
            className={styles.grid}
            role="radiogroup"
            aria-label={t("avatarCollection")}
            onKeyDown={(event) => {
              if (event.altKey || event.ctrlKey || event.metaKey) return;
              const index = ASSISTANT_AVATAR_IDS.indexOf(pending);
              const next =
                event.key === "Home"
                  ? 0
                  : event.key === "End"
                    ? ASSISTANT_AVATAR_IDS.length - 1
                    : event.key === "ArrowRight" || event.key === "ArrowDown"
                      ? (index + 1) % ASSISTANT_AVATAR_IDS.length
                      : event.key === "ArrowLeft" || event.key === "ArrowUp"
                        ? (index + ASSISTANT_AVATAR_IDS.length - 1) % ASSISTANT_AVATAR_IDS.length
                        : undefined;
              if (next === undefined) return;
              event.preventDefault();
              setPending(ASSISTANT_AVATAR_IDS[next]!);
              event.currentTarget
                .querySelectorAll<HTMLButtonElement>('[role="radio"]')
                [next]?.focus();
            }}
          >
            {ASSISTANT_AVATAR_IDS.map((id) => (
              <button
                key={id}
                type="button"
                role="radio"
                className={styles.choice}
                ref={id === pending ? selected : undefined}
                aria-checked={id === pending}
                tabIndex={id === pending ? 0 : -1}
                aria-label={t(`avatar_${id}`)}
                data-ui-avatar-choice={id}
                onClick={() => setPending(id)}
              >
                <AssistantAvatar identity={identity} avatarId={id} size={54} />
                <span>{t(`avatar_${id}`)}</span>
                <Check className={styles.check} size={13} aria-hidden="true" />
              </button>
            ))}
          </div>
          <footer className={styles.footer}>
            <Dialog.Cancel className={buttons.button} data-variant="quiet">
              {t("cancel")}
            </Dialog.Cancel>
            <button
              type="button"
              className={buttons.button}
              data-variant="primary"
              data-ui-avatar-apply
              onClick={() => {
                onChange(pending);
                setOpen(false);
              }}
            >
              {t("useAvatar")}
            </button>
          </footer>
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
}
