import { MemoryPanel } from "../settings/memory.js";
import { AssistantAvatar } from "../assistant-avatar/index.js";
import { GroupFolder } from "./folder.js";
import { TeamSourcesDialog } from "./sources.js";
import primitiveStyles from "../primitives/styles.module.css";
import { ConfirmDialog } from "../primitives/confirm-dialog.js";
import { TeamMemberForm } from "./member-form.js";
import contextStyles from "../context/styles.module.css";
import teamStyles from "./styles.module.css";
import sharedStyles from "../shared/styles.module.css";
import { Menu, MenuContent, MenuItem, MenuTrigger } from "../primitives/menu.js";
import { useAppTranslation } from "../../i18n/provider.js";
import {
  ChevronRight,
  CircleStop,
  Coordination,
  Ellipsis,
  FileText,
  MessagesSquare,
  Plus,
  UserRound,
  X,
} from "../icons/index.js";
import {
  useEffect,
  useLayoutEffect,
  useState,
  useRef,
  type KeyboardEvent,
  type ReactNode,
  type RefObject,
} from "react";
import type { Action, Snapshot } from "../../application/model.js";
import type { TeamParticipantReadModel } from "@wanex/assistant/surface";
import type { DispatchAction, DispatchActionResult } from "../shared/action.js";
import { IconButton } from "../shared/icon-button.js";

export function TeamContext(props: Parameters<typeof TeamContextContent>[0]): ReactNode {
  return <TeamContextContent key={props.snapshot.team.conversationId ?? "no-group"} {...props}/>;
}

function TeamContextContent({
  snapshot,
  dispatch,
  dispatchResult,
  pendingActionTypes,
  onClose,
  embedded = false,
  onOpenAssistants,
  panelRef,
  mobile,
  onKeyDown,
}: {
  readonly snapshot: Snapshot;
  readonly dispatch: DispatchAction;
  readonly dispatchResult: DispatchActionResult;
  readonly pendingActionTypes: ReadonlySet<Action["type"]>;
  readonly onClose: () => void;
  readonly embedded?: boolean;
  readonly onOpenAssistants?: () => void;
  readonly panelRef?: RefObject<HTMLElement | null>;
  readonly mobile?: boolean;
  readonly onKeyDown?: (event: KeyboardEvent<HTMLElement>) => void;
}): ReactNode {
  const { t } = useAppTranslation("controls");
  const { t: memoryText } = useAppTranslation("memories");
  const { t: assistantText } = useAppTranslation("assistants");
  const [showSources, setShowSources] = useState(false);
  const page = snapshot.team.page;
  const conversationId = snapshot.team.conversationId;
  const [closeConfirmation, setCloseConfirmation] = useState(false);
  const [addingMember, setAddingMember] = useState(false);
  const addButton = useRef<HTMLButtonElement>(null);
  const memberForm = useRef<HTMLDivElement>(null);
  const groupMenuButton = useRef<HTMLButtonElement>(null);
  const closeAfterMenu = useRef(false);
  const [error, setError] = useState<"coordinatorChanged" | "groupActionFailed">();
  const [pending, setPending] = useState<Action["type"]>();
  const locked = useRef(false), owner = useRef<object | undefined>(undefined);
  const coordinatorParticipantId = page?.conversation.coordinatorParticipantId;

  useLayoutEffect(() => {
    const token = {};
    owner.current = token;
    setCloseConfirmation(false);
    setError(undefined);
    return () => { if (owner.current === token) owner.current = undefined; };
  }, [conversationId, coordinatorParticipantId]);
  useEffect(() => setAddingMember(false), [conversationId]);
  useLayoutEffect(() => { if (addingMember) memberForm.current?.scrollIntoView?.({ block: "nearest" }); }, [addingMember]);

  async function manage(action: Action, onSuccess?: () => void): Promise<void> {
    if (locked.current) return;
    locked.current = true;
    const token = owner.current;
    setPending(action.type);
    setError(undefined);
    try {
      const accepted = await dispatch(action);
      if (owner.current !== token) return;
      if (!accepted) setError(action.type === "set-team-coordinator" ? "coordinatorChanged" : "groupActionFailed");
      else onSuccess?.();
    } catch {
      if (owner.current === token) setError("groupActionFailed");
    } finally {
      locked.current = false;
      if (owner.current) setPending(undefined);
    }
  }

  if (page === undefined || conversationId === undefined) {
    return (
      <aside
        ref={panelRef}
        data-ui-context-panel
        className={`${contextStyles["context-panel"]} ${teamStyles["team-context"]}`}
        aria-label={t("groupDetails")}
        {...(mobile ? { role: "dialog", "aria-modal": true, tabIndex: -1, onKeyDown } : {})}
      >
        {!embedded ? <PanelHeader title={t("groupDetails")} onClose={onClose} /> : null}
        <p className={contextStyles["context-note"]}>{t("selectGroupToManage")}</p>
      </aside>
    );
  }

  const participantBusy = pending !== undefined ||
    pendingActionTypes.has("add-team-participant") ||
    pendingActionTypes.has("update-team-participant");
  const coordinatorBusy = pending !== undefined || pendingActionTypes.has("set-team-coordinator");
  const coordinator = page.participants.find(
    (participant) => participant.participantId === coordinatorParticipantId,
  );
  const participants = page.participants.filter(
    (member) => member.kind === "agent" && member.state !== "left",
  );
  const closeBusy = pending !== undefined || pendingActionTypes.has("close-team-conversation");
  const groupMenu = <Menu modal={false}>
    <MenuTrigger>
      <button ref={groupMenuButton} type="button" className={sharedStyles["icon-button"]}
        aria-label={t("groupActions")} data-ui-group-menu-trigger><Ellipsis size={16}/></button>
    </MenuTrigger>
    <MenuContent label={t("groupActions")} side="bottom" align="end" finalFocus={() => {
      if (!closeAfterMenu.current) return true;
      closeAfterMenu.current = false;
      groupMenuButton.current?.focus({ preventScroll: true });
      setCloseConfirmation(true);
      return false;
    }}>
      <MenuItem icon={<CircleStop size={15}/>} title={t("closeGroup")} tone="danger" disabled={closeBusy}
        onSelect={() => { closeAfterMenu.current = true; }}/>
    </MenuContent>
  </Menu>;

  return (
    <aside
      ref={panelRef}
      data-ui-context-panel
      className={`${contextStyles["context-panel"]} ${teamStyles["team-context"]}`}
      aria-label={t("groupDetails")}
      data-ui-team-context
      {...(mobile ? { role: "dialog", "aria-modal": true, tabIndex: -1, onKeyDown } : {})}
    >
      {!embedded ? <PanelHeader title={page.conversation.title} onClose={onClose}>{groupMenu}</PanelHeader> : null}
      <TeamSourcesDialog
        open={showSources}
        snapshot={snapshot}
        conversationId={conversationId}
        dispatch={dispatchResult}
        onClose={() => setShowSources(false)}
      />


      <section
        className={teamStyles["team-context-section"]}
        aria-labelledby="team-participants-heading"
      >
        <div className={teamStyles["team-context-heading"]}>
          <h3 id="team-participants-heading">
            {t("participants")}<span>{participants.length}</span>
          </h3>
          {embedded ? groupMenu : null}
        </div>
        {page.conversation.mode === "coordinated" && coordinator === undefined ? (
          <p className={teamStyles["team-member-hint"]}>{assistantText("coordinatorMissing")}</p>
        ) : null}
        {error === undefined || closeConfirmation ? null : (
          <p className={teamStyles["team-coordinator-error"]} role="alert">
            {t(error)}
          </p>
        )}
        <ul className={teamStyles["team-participant-list"]}>
          {participants.map((participant) => (
            <ParticipantRow
              key={participant.participantId}
              participant={participant}
              conversationId={conversationId}
              busy={participantBusy}
              coordinatorBusy={coordinatorBusy}
              coordinated={page.conversation.mode === "coordinated"}
              coordinatorParticipantId={coordinatorParticipantId}
              onAssignCoordinator={(participantId) => {
                void manage({
                  type: "set-team-coordinator",
                  input: {
                    conversationId,
                    expectedCoordinatorParticipantId: coordinatorParticipantId ?? null,
                    coordinatorParticipantId: participantId,
                  },
                });
              }}
              dispatch={action => manage(action)}
            />
          ))}
        </ul>
      </section>

      <section className={teamStyles["team-context-section"]} data-ui-team-memory>
        <div className={teamStyles["team-context-heading"]}><h3>{memoryText("groupMemory")}</h3></div>
        <MemoryPanel scope={{ kind: "group", id: conversationId }} dispatch={dispatchResult} embedded/>
      </section>

      <section className={teamStyles["team-context-section"]} data-ui-team-mode>
        <div className={teamStyles["team-context-heading"]}><h3>{t("collaborationMethod")}</h3></div>
        <div className={teamStyles["team-context-summary"]}>
        <span className={teamStyles["team-mode-label"]}>
          {page.conversation.mode === "coordinated" ? (
            <Coordination size={14} aria-hidden="true" />
          ) : (
            <MessagesSquare size={12} aria-hidden="true" />
          )}
          {t(page.conversation.mode === "coordinated" ? "coordinated" : "discussion")}
        </span>
        </div>
      </section>

      <div className={teamStyles["team-context-settings"]}>
        <GroupFolder
          key={`folder:${conversationId}`}
          conversationId={conversationId}
          dispatch={dispatchResult}
        />
        <button
          type="button"
          className={teamStyles["team-setting-row"]}
          data-ui-action="open-team-sources"
          onClick={() => setShowSources(true)}
        >
          <FileText size={17} aria-hidden="true" />
          <span>{memoryText("groupSources")}</span>
          <ChevronRight size={15} aria-hidden="true" />
        </button>
      </div>
      <footer className={teamStyles["team-context-footer"]}>
        <button ref={addButton} type="button" className={primitiveStyles.button} data-size="compact"
          data-ui-add-team-member aria-expanded={addingMember} aria-controls="team-add-member-form" disabled={participantBusy}
          onClick={() => setAddingMember(value => !value)}><Plus size={14}/>{t("addMember")}</button>
        <div ref={memberForm} id="team-add-member-form" hidden={!addingMember}>
          <TeamMemberForm snapshot={snapshot} dispatch={dispatch} busy={participantBusy} open={addingMember}
            onClose={() => { setAddingMember(false); addButton.current?.focus({ preventScroll: true }); }}
            {...(onOpenAssistants === undefined ? {} : { onManageAssistants: onOpenAssistants })}/>
        </div>
      </footer>
      <ConfirmDialog
        open={closeConfirmation}
        title={t("closeGroup")}
        description={t("closeGroupConfirmation")}
        confirmLabel={t("closeGroup")}
        cancelLabel={t("keepOpen")}
        busy={closeBusy}
        error={error === undefined ? undefined : t(error)}
        onCancel={() => { setCloseConfirmation(false); setError(undefined); }}
        onConfirm={() => {
          void manage({ type: "close-team-conversation", input: { conversationId } }, onClose);
        }}
      />
    </aside>
  );
}

function ParticipantRow({
  participant,
  conversationId,
  busy,
  coordinatorBusy,
  coordinated,
  coordinatorParticipantId,
  onAssignCoordinator,
  dispatch,
}: {
  readonly participant: TeamParticipantReadModel;
  readonly conversationId: string;
  readonly busy: boolean;
  readonly coordinatorBusy: boolean;
  readonly coordinated: boolean;
  readonly coordinatorParticipantId: string | undefined;
  readonly onAssignCoordinator: (participantId: string) => void;
  readonly dispatch: (action: Action) => Promise<void>;
}): ReactNode {
  const { t } = useAppTranslation("controls");
  const mayManage = participant.kind === "agent" && participant.state !== "left";
  const isCoordinator = participant.participantId === coordinatorParticipantId;
  const mayCoordinate =
    coordinated && participant.kind === "agent" && participant.state === "active" && !isCoordinator;
  const stateLabel = participant.kind === "user"
      ? t("teamRequester")
      : participant.state !== "active"
        ? t(`participantState.${participant.state}`)
        : participant.role;
  return (
    <li
      data-ui-avatar-greets
      data-ui-team-participant-state={participant.state}
      data-ui-team-participant={participant.participantId}
      data-ui-team-coordinator={isCoordinator ? "true" : undefined}
    >
      {participant.kind === "agent" ? (
        <AssistantAvatar
          identity={participant.assistant?.id ?? participant.participantId}
          avatarId={participant.avatarId}
          size={32}
        />
      ) : (
        <span className={teamStyles["team-participant-icon"]} aria-hidden="true">
          <UserRound size={14} />
        </span>
      )}
      <span className={teamStyles["team-participant-copy"]}>
        <strong>{participant.kind === "user" ? t("teamYou") : participant.displayName}</strong>
        {stateLabel ? <small>{stateLabel}</small> : null}
      </span>
      {isCoordinator ? <span className={teamStyles["team-coordinator-tag"]}>{t("coordinator")}</span> : null}
      {mayManage ? (
        <span className={teamStyles["team-participant-actions"]}>
          {mayCoordinate ? <button type="button" className={primitiveStyles.button} data-size="compact" data-variant="quiet"
            data-ui-assign-coordinator={participant.participantId} disabled={coordinatorBusy || busy}
            onClick={() => onAssignCoordinator(participant.participantId)}>{t("assignCoordinator")}</button> : null}
          <Menu modal={false}>
            <MenuTrigger>
              <button
                type="button"
                className={sharedStyles["icon-button"]}
                data-ui-icon-button
                data-ui-participant-menu-trigger={participant.participantId}
                aria-label={t("participantActions", { name: participant.displayName })}
                title={t("participantActions", { name: participant.displayName })}
              >
                <Ellipsis size={16} />
              </button>
            </MenuTrigger>
            <MenuContent
              label={t("participantActions", { name: participant.displayName })}
              side="bottom"
              align="end"
              data-ui-participant-menu={participant.participantId}
            >
              <MenuItem
                title={t(participant.state === "active" ? "muteMember" : "reactivateMember")}
                {...(isCoordinator ? { description: t("reassignCoordinatorFirst") } : {})}
                disabled={busy || isCoordinator}
                onSelect={() =>
                  void dispatch({
                    type: "update-team-participant",
                    input: {
                      conversationId,
                      participantId: participant.participantId,
                      state: participant.state === "active" ? "muted" : "active",
                    },
                  })
                }
              />
              <MenuItem
                title={t("removeMember")}
                {...(isCoordinator ? { description: t("reassignCoordinatorFirst") } : {})}
                tone="danger"
                disabled={busy || isCoordinator}
                onSelect={() =>
                  void dispatch({
                    type: "update-team-participant",
                    input: {
                      conversationId,
                      participantId: participant.participantId,
                      state: "left",
                    },
                  })
                }
              />
            </MenuContent>
          </Menu>
        </span>
      ) : null}
    </li>
  );
}

function PanelHeader({
  embedded = false,
  title,
  onClose,
  children,
}: {
  readonly title: string;
  readonly embedded?: boolean;
  readonly onClose: () => void;
  readonly children?: ReactNode;
}): ReactNode {
  const { t } = useAppTranslation("controls");
  return (
    <div className={contextStyles["context-panel-header"]}>
      <h2 className={teamStyles["team-context-title"]}>{title}</h2>
      <div className={teamStyles["team-header-actions"]}>
        {children}
        {!embedded ? <IconButton qa="team-context-close" label={t("closeGroupDetails")} onClick={onClose}>
          <X size={17} />
        </IconButton> : null}
      </div>
    </div>
  );
}
