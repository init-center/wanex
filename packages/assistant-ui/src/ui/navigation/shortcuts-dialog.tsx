import type { ReactNode } from "react";
import { useAppTranslation } from "../../i18n/provider.js";
import { EditorDialog } from "../primitives/editor-dialog.js";
import { primaryModifierLabel } from "./shortcuts.js";
import styles from "./shortcuts-dialog.module.css";

interface ShortcutItem {
  readonly label: string;
  readonly keys: readonly string[];
}

interface ShortcutSection {
  readonly title: string;
  readonly items: readonly ShortcutItem[];
}

export function ShortcutsDialog({
  sendKey = "enter",
  onClose,
}: {
  readonly sendKey?: "enter" | "mod-enter";
  readonly onClose: () => void;
}): ReactNode {
  const { t } = useAppTranslation("controls");
  const mod = primaryModifierLabel();
  const isMac = mod === "⌘";

  const sections: readonly ShortcutSection[] = [
    {
      title: t("shortcuts.navigation"),
      items: [
        { label: t("shortcuts.search"), keys: [mod, "K"] },
        { label: t("shortcuts.newConversation"), keys: [mod, "N"] },
        { label: t("shortcuts.historyBack"), keys: isMac ? [mod, "["] : ["Alt", "←"] },
        { label: t("shortcuts.historyForward"), keys: isMac ? [mod, "]"] : ["Alt", "→"] },
        { label: t("shortcuts.toggleSidebar"), keys: [mod, "B"] },
        { label: t("shortcuts.toggleWorkbench"), keys: [mod, "J"] },
        { label: t("shortcuts.openSettings"), keys: [mod, ","] },
        { label: t("shortcuts.showShortcuts"), keys: [mod, "/"] },
      ],
    },
    {
      title: t("shortcuts.conversation"),
      items: [
        { label: t("shortcuts.findInConversation"), keys: [mod, "F"] },
        { label: t("shortcuts.summonDesktop"), keys: [mod, isMac ? "⇧" : "Shift", "Space"] },
      ],
    },
    {
      title: t("shortcuts.composer"),
      items: [
        {
          label: t("shortcuts.sendMessage"),
          keys: sendKey === "mod-enter" ? [mod, "↵"] : ["↵"],
        },
        { label: t("shortcuts.slashCommands"), keys: ["/"] },
        { label: t("shortcuts.mentionFiles"), keys: ["@"] },
        { label: t("shortcuts.adoptSuggestion"), keys: ["Tab"] },
      ],
    },
    {
      title: t("shortcuts.approvals"),
      items: [
        { label: t("shortcuts.approveOnce"), keys: ["Y"] },
        { label: t("shortcuts.denyApproval"), keys: ["N"] },
        { label: t("shortcuts.approveAllOrSession"), keys: ["A"] },
      ],
    },
  ];

  return (
    <EditorDialog
      title={t("shortcuts.title")}
      closeLabel={t("cancel")}
      busy={false}
      onClose={onClose}
    >
      <div className={styles["body"]} data-ui-shortcuts-dialog>
        {sections.map((section) => (
          <section key={section.title} className={styles["section"]}>
            <h3 className={styles["heading"]}>{section.title}</h3>
            <ul className={styles["list"]}>
              {section.items.map((item) => (
                <li key={item.label} className={styles["row"]}>
                  <span>{item.label}</span>
                  <span className={styles["keys"]}>
                    {item.keys.map((key, idx) => (
                      <kbd key={idx} className={styles["key"]}>
                        {key}
                      </kbd>
                    ))}
                  </span>
                </li>
              ))}
            </ul>
          </section>
        ))}
      </div>
    </EditorDialog>
  );
}
