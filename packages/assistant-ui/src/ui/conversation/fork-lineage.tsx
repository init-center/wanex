import { useState, type ReactNode } from "react";
import type { ConversationBranchLink, ConversationForkProvenance } from "@wanex/assistant";
import { ChevronDown, GitBranch } from "../icons/index.js";
import { Menu, MenuContent, MenuItem, MenuTrigger } from "../primitives/menu.js";
import { useAppTranslation } from "../../i18n/provider.js";
import styles from "./fork.module.css";

export function ForkOriginDivider({
  fork,
  onSelectSession,
}: {
  readonly fork: ConversationForkProvenance;
  readonly onSelectSession: (sessionId: string) => void;
}): ReactNode {
  const { t } = useAppTranslation("conversation");
  const [siblingsOpen, setSiblingsOpen] = useState(false);
  const canOpenSource = !fork.sourceDeleted && fork.sourceSessionStatus !== "archived";
  const siblings = fork.siblings ?? [];
  const label = fork.sourceDeleted
    ? t("branchedFromDeleted")
    : fork.sourceSessionStatus === "archived"
      ? t("branchedFromArchived", { title: fork.sourceSessionTitle ?? fork.sourceSessionId })
      : fork.sourceSessionTitle
        ? t("branchedFromLabel", { title: fork.sourceSessionTitle })
        : t("branchedFromUntitled");

  return (
    <div className={styles.divider} role="note" data-ui-fork-origin-divider>
      <span className={styles.dividerInner}>
        <GitBranch size={13} aria-hidden="true" />
        <span className={styles.dividerLabel}>{label}</span>
        {canOpenSource ? (
          <button
            type="button"
            className={styles.dividerLink}
            data-ui-fork-open-source={fork.sourceSessionId}
            onClick={() => onSelectSession(fork.sourceSessionId)}
          >
            {t("branchViewOriginal")}
          </button>
        ) : null}
        {siblings.length > 0 ? (
          <>
            <span aria-hidden="true">·</span>
            <Menu open={siblingsOpen} onOpenChange={setSiblingsOpen} modal={false}>
              <MenuTrigger>
                <button
                  type="button"
                  className={styles.branchPill}
                  data-ui-sibling-branches
                  aria-label={t("siblingBranchesMenu")}
                >
                  <span>{t("siblingBranches", { count: siblings.length })}</span>
                  <ChevronDown size={11} aria-hidden="true" />
                </button>
              </MenuTrigger>
              <MenuContent
                label={t("siblingBranchesMenu")}
                side="bottom"
                align="center"
                data-ui-sibling-branches-menu
              >
                {siblings.map((sibling) => {
                  const title = sibling.title ?? sibling.sessionId;
                  const archived = sibling.status === "archived";
                  return (
                    <MenuItem
                      key={sibling.sessionId}
                      icon={<GitBranch size={14} />}
                      title={archived ? `${title} · ${t("branchArchivedTag")}` : title}
                      disabled={archived}
                      onSelect={() => {
                        setSiblingsOpen(false);
                        if (!archived) onSelectSession(sibling.sessionId);
                      }}
                    />
                  );
                })}
              </MenuContent>
            </Menu>
          </>
        ) : null}
      </span>
    </div>
  );
}

export function BranchLinksPill({
  branches,
  onSelectSession,
}: {
  readonly branches: readonly ConversationBranchLink[];
  readonly onSelectSession: (sessionId: string) => void;
}): ReactNode {
  const { t } = useAppTranslation("conversation");
  const [open, setOpen] = useState(false);
  if (branches.length === 0) return null;
  const activeFirst = [...branches].sort((a, b) => {
    if (a.status !== b.status) return a.status === "active" ? -1 : 1;
    return b.createdAt - a.createdAt;
  });

  return (
    <Menu open={open} onOpenChange={setOpen} modal={false}>
      <MenuTrigger>
        <button
          type="button"
          className={styles.branchPill}
          data-ui-branch-links
          aria-label={t("branchLinksMenu")}
        >
          <GitBranch size={12} aria-hidden="true" />
          <span>{t("branchCount", { count: branches.length })}</span>
          <ChevronDown size={11} aria-hidden="true" />
        </button>
      </MenuTrigger>
      <MenuContent label={t("branchLinksMenu")} side="bottom" align="start" data-ui-branch-links-menu>
        {activeFirst.map((branch) => {
          const title = branch.title ?? branch.sessionId;
          const archived = branch.status === "archived";
          return (
            <MenuItem
              key={branch.sessionId}
              icon={<GitBranch size={14} />}
              title={archived ? `${title} · ${t("branchArchivedTag")}` : title}
              disabled={archived}
              onSelect={() => {
                setOpen(false);
                if (!archived) onSelectSession(branch.sessionId);
              }}
            />
          );
        })}
      </MenuContent>
    </Menu>
  );
}
