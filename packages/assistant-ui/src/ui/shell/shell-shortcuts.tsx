import type { Action, Snapshot } from "../../application/model.js";
import type { useAppTranslation } from "../../i18n/provider.js";
import type { Shortcut } from "../commands/catalog.js";
import type { ComposerCommand } from "../composer/commands.js";
import type { useContextCompaction } from "../conversation/context-compaction-control.js";
import { formatShortcut } from "../navigation/shortcuts.js";
import {
  downloadConversationMarkdown,
  formatConversationMarkdown,
  formatTeamConversationMarkdown,
} from "../conversation/export-markdown.js";
import {
  Command,
  Download,
  FolderOpen,
  GitBranch,
  ListChecks,
  ListCollapse,
  MessageCircleQuestion,
  Moon,
  PanelLeft,
  PanelRight,
  Plus,
  Search,
  Settings2,
  Target,
} from "../icons/index.js";

export interface ShellCommandsContext {
  readonly snapshot: Snapshot;
  readonly teamSelected: boolean;
  readonly pendingQuestion: boolean;
  readonly modeBusy: boolean;
  readonly uploading: boolean;
  readonly connectionUnavailable: boolean;
  readonly draftEnabled: boolean;
  readonly planning: boolean;
  readonly goalInProgress: boolean;
  readonly canForkCurrentConversation: boolean;
  readonly sidebarCollapsed: boolean;
  readonly workbenchOpen: boolean;
  readonly folderBusy: boolean;
  readonly navigationPending: boolean;
  readonly pendingActionTypes: ReadonlySet<Action["type"]>;
  readonly modifier: string;
  readonly compaction: ReturnType<typeof useContextCompaction>;
  readonly t: ReturnType<typeof useAppTranslation<"shell">>["t"];
  readonly controlsT: ReturnType<typeof useAppTranslation<"controls">>["t"];
  readonly commandsT: ReturnType<typeof useAppTranslation<"commands">>["t"];
  readonly workbenchT: ReturnType<typeof useAppTranslation<"workbench">>["t"];
  readonly conversationT: ReturnType<typeof useAppTranslation<"conversation">>["t"];
  readonly selectPlanMode: (enabled: boolean) => void;
  readonly openGoal: (fromComposer?: boolean) => void;
  readonly openAside: () => void;
  readonly startNewConversation: () => void;
  readonly requestForkCurrent: () => void;
  readonly openSettingsFromPalette: () => void;
  readonly toggleSidebar: () => void;
  readonly toggleWorkbenchPanel: () => void;
  readonly openFindFromPalette: () => void;
  readonly onConversationCommandFromPalette: (command: ComposerCommand) => void;
  readonly onExportedConversation: () => void;
  readonly toggleTheme: () => void;
  readonly openShortcutsFromPalette: () => void;
  readonly addWorkspaceFolder: () => void;
}

export function buildShellCommands(ctx: ShellCommandsContext): {
  readonly conversationCommands: readonly ComposerCommand[];
  readonly actionCommands: readonly ComposerCommand[];
  readonly shortcuts: readonly Shortcut[];
} {
  const { snapshot, teamSelected, compaction, t, controlsT, commandsT, workbenchT, conversationT } =
    ctx;
  const state = snapshot.view;
  const conversation = snapshot.conversation;
  const conversationCommands: ComposerCommand[] = [];

  if (
    !teamSelected &&
    !ctx.pendingQuestion &&
    !ctx.modeBusy &&
    !ctx.uploading &&
    !ctx.connectionUnavailable &&
    ctx.draftEnabled &&
    (conversation.operation?.approvals?.items.length ?? 0) === 0
  ) {
    conversationCommands.push(
      {
        id: "plan",
        slash: "/plan",
        title: controlsT("planMode"),
        description: commandsT(ctx.planning ? "leavePlan" : "enterPlan"),
        icon: <ListChecks size={16} />,
        select: () => ctx.selectPlanMode(!ctx.planning),
      },
      {
        id: "goal",
        slash: "/goal",
        title: ctx.goalInProgress ? commandsT("viewGoal") : controlsT("setGoal"),
        description: commandsT(ctx.goalInProgress ? "viewGoal" : "writeGoal"),
        icon: <Target size={16} />,
        select: () => ctx.openGoal(true),
      },
    );
    if (conversation.sessionId !== undefined && state.sideQueryCanStart) {
      conversationCommands.push({
        id: "aside",
        slash: "/aside",
        title: controlsT("temporaryQuestion"),
        description: commandsT("askAside"),
        icon: <MessageCircleQuestion size={16} />,
        select: ctx.openAside,
      });
    }
  }

  const canCompact =
    !teamSelected &&
    conversation.sessionId !== undefined &&
    compaction.result?.sessionId === conversation.sessionId &&
    compaction.result.canCompact &&
    !compaction.working &&
    !compaction.busy &&
    !compaction.error;

  const actionCommands: ComposerCommand[] = [...conversationCommands];
  if (conversationCommands.length && conversation.sessionId) {
    actionCommands.push({
      id: "new",
      slash: "/new",
      title: controlsT("newConversation"),
      description: controlsT("newConversation"),
      icon: <Plus size={16} />,
      select: ctx.startNewConversation,
    });
    if (canCompact) {
      actionCommands.push({
        id: "compact",
        slash: "/compact",
        title: commandsT("compact"),
        description: commandsT("compact"),
        icon: <ListCollapse size={16} />,
        select: () => {
          void compaction.compact();
        },
      });
    }
    if (ctx.canForkCurrentConversation) {
      actionCommands.push({
        id: "fork",
        slash: "/fork",
        title: commandsT("forkConversation"),
        description: commandsT("forkConversationDescription"),
        icon: <GitBranch size={16} />,
        select: ctx.requestForkCurrent,
      });
    }
  }

  const isMac = ctx.modifier === "⌘";
  const hotkey = (key: string) => formatShortcut(key, { mac: isMac });
  const shortcuts: Shortcut[] = [
    {
      id: "new",
      title: controlsT("newConversation"),
      icon: <Plus size={16} />,
      hotkey: hotkey("N"),
      select: ctx.startNewConversation,
    },
    {
      id: "settings",
      title: controlsT("openSettings"),
      icon: <Settings2 size={16} />,
      hotkey: hotkey(","),
      select: ctx.openSettingsFromPalette,
    },
    {
      id: "sidebar",
      title: controlsT(ctx.sidebarCollapsed ? "showSidebar" : "hideSidebar"),
      icon: <PanelLeft size={16} />,
      hotkey: hotkey("B"),
      select: ctx.toggleSidebar,
    },
    {
      id: "workbench",
      title: workbenchT(ctx.workbenchOpen ? "closePanel" : "openPanel"),
      icon: <PanelRight size={16} />,
      hotkey: hotkey("J"),
      select: ctx.toggleWorkbenchPanel,
    },
    ...((!teamSelected && conversation.historyRows.length > 0) ||
    (teamSelected && (snapshot.team.page?.messages.length ?? 0) > 0)
      ? [
          {
            id: "find-in-conversation",
            title: commandsT("findInConversation"),
            icon: <Search size={16} />,
            hotkey: hotkey("F"),
            select: ctx.openFindFromPalette,
          },
        ]
      : []),
    ...(ctx.canForkCurrentConversation
      ? [
          {
            id: "fork",
            title: commandsT("forkConversation"),
            icon: <GitBranch size={16} />,
            select: ctx.requestForkCurrent,
          },
        ]
      : []),
    ...conversationCommands.map((command) => ({
      ...command,
      select: () => ctx.onConversationCommandFromPalette(command),
    })),
  ];

  if (canCompact) {
    shortcuts.push({
      id: "compact",
      slash: "/compact",
      title: commandsT("compact"),
      icon: <ListCollapse size={16} />,
      select: () => {
        void compaction.compact();
      },
    });
  }

  const hasExportableHistory =
    !teamSelected &&
    conversation.historyRows.some((row) => !row.superseded && row.role !== "tool");
  const teamPage =
    teamSelected && snapshot.team.state === "ready" ? snapshot.team.page : undefined;
  const hasExportableTeamHistory =
    teamPage !== undefined &&
    teamPage.messages.some((message) => message.continuesDeliveryId === undefined);

  if (hasExportableHistory || hasExportableTeamHistory) {
    shortcuts.push({
      id: "export-markdown",
      slash: "/export",
      title: commandsT("exportConversation"),
      icon: <Download size={16} />,
      select: () => {
        if (teamPage !== undefined) {
          const title = teamPage.conversation.title;
          const markdown = formatTeamConversationMarkdown({
            title,
            mode: teamPage.conversation.mode,
            participants: teamPage.participants,
            messages: teamPage.messages,
            labels: {
              untitled: t("groupConversation"),
              modeLabel: controlsT(
                teamPage.conversation.mode === "coordinated" ? "coordinated" : "discussion",
              ),
              user: controlsT("teamYou"),
              assistant: conversationT("assistant"),
              system: conversationT("system"),
            },
          });
          downloadConversationMarkdown(title, markdown);
          ctx.onExportedConversation();
          return;
        }
        const activeRow = state.recentSessions.find(
          (row) => row.sessionId === conversation.sessionId,
        );
        const title = activeRow?.label;
        const markdown = formatConversationMarkdown({
          title,
          rows: conversation.historyRows,
          labels: {
            untitled: controlsT("newConversation"),
            user: controlsT("teamYou"),
            assistant: conversationT("assistant"),
            system: conversationT("system"),
          },
        });
        downloadConversationMarkdown(title, markdown);
        ctx.onExportedConversation();
      },
    });
  }

  if (!ctx.pendingActionTypes.has("update-preferences")) {
    shortcuts.push({
      id: "theme",
      title: controlsT("toggleTheme"),
      icon: <Moon size={16} />,
      select: ctx.toggleTheme,
    });
  }

  shortcuts.push({
    id: "keyboard-shortcuts",
    title: controlsT("shortcuts.showShortcuts"),
    icon: <Command size={16} />,
    hotkey: hotkey("/"),
    select: ctx.openShortcutsFromPalette,
  });

  if (
    !teamSelected &&
    state.workspaceFolders.available &&
    state.workspaceFolders.canPick &&
    !ctx.folderBusy &&
    !ctx.uploading &&
    !ctx.navigationPending &&
    !ctx.connectionUnavailable
  ) {
    shortcuts.push({
      id: "folder",
      title: controlsT("addFolder"),
      icon: <FolderOpen size={16} />,
      select: ctx.addWorkspaceFolder,
    });
  }

  return { conversationCommands, actionCommands, shortcuts };
}
