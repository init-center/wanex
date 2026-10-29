import { AssistantAvatar } from "../assistant-avatar/index.js";
import { GroupProject } from "./project.js";
import { TeamSourcesDialog } from "./sources.js";
import primitiveStyles from "../primitives/styles.module.css";
import { TeamMemberForm } from "./member-form.js";
import contextStyles from "../context/styles.module.css";
import teamStyles from "./styles.module.css";
import interactionsStyles from "../conversation/interactions.module.css";
import sharedStyles from "../shared/styles.module.css";
import { Menu, MenuContent, MenuItem, MenuTrigger } from "../primitives/menu.js";
import { useAppTranslation } from "../../i18n/provider.js";
import {
  Check,
  CircleStop,
  Coordination,
  Ellipsis,
  MessagesSquare,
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
import { cx } from "../cx.js";

export function TeamContext({
  snapshot,
  dispatch,
  dispatchResult,
  pendingActionTypes,
  onClose,
  panelRef,
  mobile,
  onKeyDown,
}: {
  readonly snapshot: Snapshot;
  readonly dispatch: DispatchAction;
  readonly dispatchResult: DispatchActionResult;
  readonly pendingActionTypes: ReadonlySet<Action["type"]>;
  readonly onClose: () => void;
  readonly panelRef?: RefObject<HTMLElement | null>;
  readonly mobile?: boolean;
  readonly onKeyDown?: (event: KeyboardEvent<HTMLElement>) => void;
}): ReactNode {
  const { t } = useAppTranslation("controls");
  const { t: memoryText } = useAppTranslation("memories");
  const [showSources, setShowSources] = useState(false);
  const page = snapshot.team.page;
  const conversationId = snapshot.team.conversationId;
  const [closeConfirmation, setCloseConfirmation] = useState(false);
  const [coordinatorError, setCoordinatorError] = useState<"coordinatorChanged">();
  const coordinatorParticipantId = page?.conversation.coordinatorParticipantId;

  useEffect(() => {
    setCloseConfirmation(false);
    setCoordinatorError(undefined);
  }, [conversationId, coordinatorParticipantId]);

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

  return (
    <aside
      ref={panelRef}
      data-ui-context-panel
      className={contextStyles["context-panel"]}
      aria-label={t("groupDetails")}
      data-ui-team-context
      {...(mobile ? { role: "dialog", "aria-modal": true, tabIndex: -1, onKeyDown } : {})}
    >
      <PanelHeader title={page.conversation.title} onClose={onClose} />
      <button
        type="button"
        className={primitiveStyles.button}
        data-variant="quiet"
        data-ui-action="open-team-sources"
        onClick={() => setShowSources(true)}
      >
        {memoryText("groupSources")}
      </button>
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
        <span>{t("activeAgents", { count: page.conversation.activeAgentCount })}</span>
      </div>

      {page.conversation.mode === "coordinated" ? (
        <section
          className={cx(teamStyles["team-context-section"], teamStyles["team-coordinator-section"])}
          aria-labelledby="team-coordinator-heading"
        >
          <div className={teamStyles["team-context-heading"]}>
            <h3 id="team-coordinator-heading">{t("coordinator")}</h3>
            <span>{t(coordinator === undefined ? "required" : "assigned")}</span>
          </div>
          <div className={teamStyles["team-coordinator-status"]} data-ui-team-coordinator>
            {coordinator === undefined ? null : (
              <AssistantAvatar
                identity={coordinator.assistant?.id ?? coordinator.participantId}
                avatarId={coordinator.avatarId}
                size={24}
              />
            )}
            <strong>{coordinator?.displayName ?? t("notAssigned")}</strong>
          </div>
          {coordinatorError === undefined ? null : (
            <p className={teamStyles["team-coordinator-error"]} role="alert">
              {t(coordinatorError)}
            </p>
          )}
        </section>
      ) : null}

      <section
        className={teamStyles["team-context-section"]}
        aria-labelledby="team-participants-heading"
      >
        <div className={teamStyles["team-context-heading"]}>
          <h3 id="team-participants-heading">{t("participants")}</h3>
          <span>
            {
              page.participants.filter(
                (member) => member.kind === "agent" && member.state !== "left",
              ).length
            }
          </span>
        </div>
        <ul className={teamStyles["team-participant-list"]}>
          {page.participants
            .filter((member) => member.kind === "agent" && member.state !== "left")
            .map((participant) => (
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
      </section>

      <section className={teamStyles["team-context-section"]} aria-labelledby="add-agent-heading">
        <div className={teamStyles["team-context-heading"]}>
          <h3 id="add-agent-heading">{t("addMember")}</h3>
        </div>
        <TeamMemberForm
          key={conversationId}
          snapshot={snapshot}
          dispatch={dispatch}
          busy={participantBusy}
        />
      </section>

      <GroupProject
        key={`project:${conversationId}`}
        conversationId={conversationId}
        dispatch={dispatchResult}
      />
      <section
        className={cx(teamStyles["team-context-section"], teamStyles["team-danger-zone"])}
        aria-label={t("groupActions")}
      >
        {closeConfirmation ? (
          <div className={teamStyles["team-close-confirmation"]}>
            <p>{t("closeGroupConfirmation")}</p>
            <div>
              <button
                type="button"
                onClick={() => setCloseConfirmation(false)}
                disabled={pendingActionTypes.has("close-team-conversation")}
              >
                <X size={14} /> {t("keepOpen")}
              </button>
              <button
                type="button"
                className={teamStyles["is-danger"]}
                disabled={pendingActionTypes.has("close-team-conversation")}
                onClick={() =>
                  void dispatch({
                    type: "close-team-conversation",
                    input: { conversationId },
                  }).then((closed) => {
                    if (closed) onClose();
                  })
                }
              >
                <Check size={14} /> {t("closeGroup")}
              </button>
            </div>
          </div>
        ) : (
          <button
            type="button"
            className={teamStyles["team-close-button"]}
            onClick={() => setCloseConfirmation(true)}
          >
            <CircleStop size={14} /> {t("closeGroup")}
          </button>
        )}
      </section>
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
      : (participant.role ?? t(`participantState.${participant.state}`));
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
        <small>{stateLabel}</small>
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
}: {
  readonly title: string;
  readonly onClose: () => void;
}): ReactNode {
  const { t } = useAppTranslation("controls");
  return (
    <div className={contextStyles["context-panel-header"]}>
      <div>
        <span className={interactionsStyles["eyebrow"]}>{t("group")}</span>
        <h2>{title}</h2>
      </div>
      <IconButton qa="team-context-close" label={t("closeGroupDetails")} onClick={onClose}>
        <X size={17} />
      </IconButton>
    </div>
  );
}
