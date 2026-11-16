import { Menu as Dropdown } from "@base-ui/react/menu";
import { useEffect, useRef, useState, type ReactNode } from "react";
import {
  ASSISTANT_AVATAR_IDS,
  assistantAvatarId,
  type AssistantAvatarId,
} from "@wanex/assistant/assistants";
import { useAppTranslation } from "../../i18n/provider.js";
import { Menu, MenuContent, MenuTrigger } from "../primitives/menu.js";
import { Pencil } from "../icons/index.js";
import { AssistantAvatar } from "./index.js";
import { cx } from "../cx.js";
import floating from "../primitives/styles.module.css";
import styles from "./styles.module.css";

/** Selection changes only the enclosing editor's draft, never the saved profile. */
export function AssistantAvatarPicker({ identity, avatarId, disabled, onChange }: {
  readonly identity: string;
  readonly avatarId?: AssistantAvatarId | undefined;
  readonly disabled: boolean;
  readonly onChange: (value: AssistantAvatarId) => void;
}): ReactNode {
  const { t } = useAppTranslation("assistants");
  const trigger = useRef<HTMLButtonElement>(null);
  const selected = assistantAvatarId(identity, avatarId);
  const [open, setOpen] = useState(false);
  useEffect(() => { if (disabled) setOpen(false); }, [disabled]);
  return <Menu open={open && !disabled} onOpenChange={setOpen}>
    <MenuTrigger><button ref={trigger} type="button" disabled={disabled} className={styles.edit}
      aria-label={t("changeAvatar")} title={t("changeAvatar")} data-ui-avatar-edit>
      <AssistantAvatar identity={identity} avatarId={avatarId} size={72} />
      <span className={styles.editMark} aria-hidden="true"><Pencil size={14} /></span>
    </button></MenuTrigger>
    <MenuContent label={t("chooseAvatar")} side="bottom" align="start" className={cx(floating.menu, styles.popup)} data-ui-avatar-picker
      onKeyDownCapture={event => {
        if (event.altKey || event.ctrlKey || event.metaKey) return;
        const choices = [...event.currentTarget.querySelectorAll<HTMLElement>('[role="menuitemradio"]')];
        const index = choices.indexOf(document.activeElement as HTMLElement);
        const next = event.key === "Home" ? 0 : event.key === "End" ? choices.length - 1
          : event.key === "ArrowRight" ? (index + 1) % choices.length
          : event.key === "ArrowLeft" ? (index + choices.length - 1) % choices.length
          : event.key === "ArrowDown" ? (Math.max(index, 0) + 4) % choices.length
          : event.key === "ArrowUp" ? (Math.max(index, 0) + choices.length - 4) % choices.length : undefined;
        if (next === undefined) return;
        event.preventDefault(); event.stopPropagation(); choices[next]?.focus({ preventScroll: true });
      }}>
      <Dropdown.RadioGroup value={selected} className={styles.grid} onValueChange={value => {
        const id = ASSISTANT_AVATAR_IDS.find(id => id === value);
        if (id !== undefined && !disabled) onChange(id);
      }}>
        {ASSISTANT_AVATAR_IDS.map(id => <Dropdown.RadioItem key={id} value={id} disabled={disabled}
          render={<button type="button" />} nativeButton className={styles.choice}
          onClick={() => setOpen(false)}
          aria-label={t(`avatar_${id}`)} data-ui-avatar-choice={id}>
          <AssistantAvatar identity={identity} avatarId={id} size={56} />
          <span>{id === "pearl" ? t("avatarShort_pearl") : t(`avatar_${id}`)}</span>
        </Dropdown.RadioItem>)}
      </Dropdown.RadioGroup>
    </MenuContent>
  </Menu>;
}
