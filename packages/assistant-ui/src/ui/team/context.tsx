import { AssistantAvatar } from "../assistant-avatar/index.js";
import { GroupProject } from "./project.js";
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

export function TeamContext({
  snapshot,
  dispatch,
  dispatchResult,
  pendingActionTypes,
  onClose,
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
  const groupMenuButton = useRef<HTMLButtonElement>(null);
  const closeAfterMenu = useRef(false);
  const [coordinatorError, setCoordinatorError] = useState<"coordinatorChanged">();
  const coordinatorParticipantId = page?.conversation.coordinatorParticipantId;

  useEffect(() => {
    setCloseConfirmation(false);
    setCoordinatorError(undefined);
  }, [conversationId, coordinatorParticipantId]);
  useEffect(() => setAddingMember(false), [conversationId]);

  if (page === undefined || conversationId === undefined) {
    return (
      <aside
        ref={panelRef}
        data-ui-context-panel
        className={contextStyles["context-panel"]}
        aria-label={t("groupDetails")}
        {...(mobile ? { role: "dialog", "aria-modal": true, tabIndex: -1, onKeyDown } : {})}
      >
        <PanelHeader title={t("groupDetails")} onClose={onClose} />
        <p className={contextStyles["context-note"]}>{t("selectGroupToManage")}</p>
      </aside>
    );
  }

  const participantBusy =
    pendingActionTypes.has("add-team-participant") ||
    pendingActionTypes.has("update-team-participant");
  const coordinatorBusy = pendingActionTypes.has("set-team-coordinator");
  const coordinator = page.participants.find(
    (participant) => participant.participantId === coordinatorParticipantId,
  );
  const participants = page.participants.filter(
    (member) => member.kind === "agent" && member.state !== "left",
  );
  const closeBusy = pendingActionTypes.has("close-team-conversation");

  return (
    <aside
      ref={panelRef}
      data-ui-context-panel
      className={contextStyles["context-panel"]}
      aria-label={t("groupDetails")}
      data-ui-team-context
      {...(mobile ? { role: "dialog", "aria-modal": true, tabIndex: -1, onKeyDown } : {})}
    >
      <PanelHeader title={page.conversation.title} onClose={onClose}>
        <Menu modal={false}>
          <MenuTrigger asChild>
            <button
              ref={groupMenuButton}
              type="button"
              className={sharedStyles["icon-button"]}
              aria-label={t("groupActions")}
              data-ui-group-menu-trigger
            >
              <Ellipsis size={17} />
            </button>
          </MenuTrigger>
          <MenuContent
            label={t("groupActions")}
            side="bottom"
            align="end"
            onCloseAutoFocus={(event) => {
              if (!closeAfterMenu.current) return;
              closeAfterMenu.current = false;
              event.preventDefault();
              groupMenuButton.current?.focus({ preventScroll: true });
              setCloseConfirmation(true);
            }}
          >
            <MenuItem
              icon={<CircleStop size={15} />}
              title={t("closeGroup")}
              tone="danger"
              disabled={closeBusy}
              onSelect={() => {
                closeAfterMenu.current = true;
              }}
            />
          </MenuContent>
        </Menu>
      </PanelHeader>
      <TeamSourcesDialog
        open={showSources}
        snapshot={snapshot}
        conversationId={conversationId}
        dispatch={dispatchResult}
        onClose={() => setShowSources(false)}
      />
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

      <section
        className={teamStyles["team-context-section"]}
        aria-labelledby="team-participants-heading"
      >
        <div className={teamStyles["team-context-heading"]}>
          <h3 id="team-participants-heading">
            {t("participants")} <span>{participants.length}</span>
          </h3>
          <button
            ref={addButton}
            type="button"
            className={primitiveStyles.button}
            data-variant="quiet"
            data-size="compact"
            data-ui-add-team-member
            aria-expanded={addingMember}
            aria-controls="team-add-member-form"
            disabled={participantBusy}
            onClick={() => setAddingMember((value) => !value)}
          >
            <Plus size={14} />
            {t("addMember")}
          </button>
        </div>
        {page.conversation.mode === "coordinated" && coordinator === undefined ? (
          <p className={teamStyles["team-member-hint"]}>{assistantText("coordinatorMissing")}</p>
        ) : null}
        {coordinatorError === undefined ? null : (
          <p className={teamStyles["team-coordinator-error"]} role="alert">
            {t(coordinatorError)}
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
                setCoordinatorError(undefined);
                void dispatch({
                  type: "set-team-coordinator",
                  input: {
                    conversationId,
                    expectedCoordinatorParticipantId: coordinatorParticipantId ?? null,
                    coordinatorParticipantId: participantId,
                  },
                }).then((succeeded) => {
                  if (!succeeded) {
                    setCoordinatorError("coordinatorChanged");
                  }
                });
              }}
              dispatch={dispatch}
            />
          ))}
        </ul>
        <div id="team-add-member-form" hidden={!addingMember}>
          <TeamMemberForm
            key={conversationId}
            snapshot={snapshot}
            dispatch={dispatch}
            busy={participantBusy}
            open={addingMember}
            onClose={() => {
              setAddingMember(false);
              addButton.current?.focus({ preventScroll: true });
            }}
            {...(onOpenAssistants === undefined ? {} : { onManageAssistants: onOpenAssistants })}
          />
        </div>
      </section>

      <div className={teamStyles["team-context-settings"]}>
        <GroupProject
          key={`project:${conversationId}`}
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
      <ConfirmDialog
        open={closeConfirmation}
        title={t("closeGroup")}
        description={t("closeGroupConfirmation")}
        confirmLabel={t("closeGroup")}
        cancelLabel={t("keepOpen")}
        busy={closeBusy}
        onCancel={() => setCloseConfirmation(false)}
        onConfirm={() => {
          void dispatch({ type: "close-team-conversation", input: { conversationId } }).then(
            (closed) => {
              if (closed) onClose();
            },
          );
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
  readonly dispatch: DispatchAction;
}): ReactNode {
  const { t } = useAppTranslation("controls");
  const mayManage = participant.kind === "agent" && participant.state !== "left";
  const isCoordinator = participant.participantId === coordinatorParticipantId;
  const mayCoordinate =
    coordinated && participant.kind === "agent" && participant.state === "active" && !isCoordinator;
  const stateLabel = isCoordinator
    ? participant.role === undefined
      ? t("coordinator")
      : t("coordinatorRole", { role: participant.role })
    : participant.kind === "user"
      ? t("teamRequester")
      : participant.state !== "active"
        ? t(`participantState.${participant.state}`)
        : participant.role;
  return (
    <li
      data-ui-team-participant-state={participant.state}
      data-ui-team-coordinator={isCoordinator ? "true" : undefined}
    >
      {participant.kind === "agent" ? (
        <AssistantAvatar
          identity={participant.assistant?.id ?? participant.participantId}
          avatarId={participant.avatarId}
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
      {mayManage ? (
        <span className={teamStyles["team-participant-actions"]}>
          <Menu modal={false}>
            <MenuTrigger asChild>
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
              {mayCoordinate ? (
                <MenuItem
                  title={t("assignCoordinator")}
                  disabled={coordinatorBusy || busy}
                  onSelect={() => onAssignCoordinator(participant.participantId)}
                />
              ) : null}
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
  title,
  onClose,
  children,
}: {
  readonly title: string;
  readonly onClose: () => void;
  readonly children?: ReactNode;
}): ReactNode {
  const { t } = useAppTranslation("controls");
  return (
    <div className={contextStyles["context-panel-header"]}>
      <h2 className={teamStyles["team-context-title"]}>{title}</h2>
      <div className={teamStyles["team-header-actions"]}>
        {children}
        <IconButton qa="team-context-close" label={t("closeGroupDetails")} onClick={onClose}>
          <X size={17} />
        </IconButton>
      </div>
    </div>
  );
}
