import { isSendKey, rendererPreferences } from "../shared/renderer-preferences.js";
import { AssistantAvatar } from "../assistant-avatar/index.js";
import { Select } from "../primitives/select.js";
import { teamModelIssue } from "../../application/team/model-readiness.js";
import { CircleStop, AtSign } from "../icons/index.js";
import teamStyles from "./styles.module.css";
import composerStyles from "../composer/styles.module.css";
import sharedStyles from "../shared/styles.module.css";
import { useAppTranslation } from "../../i18n/provider.js";
import { ArrowUp } from "../icons/index.js";
import {
  useState,
  useRef,
  type FormEvent,
  type KeyboardEvent as ReactKeyboardEvent,
  type ReactNode,
} from "react";
import type { Snapshot } from "../../application/model.js";
import type { DispatchAction } from "../shared/action.js";
import type { ControlsTranslator } from "../../i18n/controls.js";

interface TeamDraft {
  readonly text: string;
  readonly target?: string;
  readonly admissionKey?: string;
}

export function TeamComposer({
  snapshot,
  dispatch,
  drafts,
  onOpenModels,
}: {
  readonly snapshot: Snapshot;
  readonly dispatch: DispatchAction;
  readonly drafts: Map<string, TeamDraft>;
  readonly onOpenModels: () => void;
}): ReactNode {
  const { t } = useAppTranslation("controls");
  const draftKey = `team:${snapshot.team.conversationId}`;
  const [, renderDraft] = useState(0);
  const entry = drafts.get(draftKey) ?? { text: "" };
  const draft = entry.text;
  const target = entry.target ?? "all";
  const setEntry = (value: TeamDraft) => {
    drafts.set(draftKey, value);
    renderDraft(value => value + 1);
  };
  const [stopping, setStopping] = useState(false);
  const [sending, setSending] = useState(false);
  const sendingRef = useRef(false);
  const conversationId = snapshot.team.conversationId;
  const page = snapshot.team.page;
  const availability = teamComposerAvailability(snapshot, t, target);
  const coordinated = page?.conversation.mode === "coordinated";
  const targetValid =
    coordinated ||
    target === "all" ||
    page?.participants.some(
      (member) =>
        member.participantId === target && member.state === "active" && member.kind === "agent",
    );
  const coordinator = coordinated
    ? page.participants.find(
        (participant) => participant.participantId === page.conversation.coordinatorParticipantId,
      )
    : undefined;

  function updateDraft(value: string): void {
    setEntry({ text: value, target });
  }

  function submit(event?: FormEvent<HTMLFormElement>): void {
    event?.preventDefault();
    const text = draft.trim();
    if (
      conversationId === undefined ||
      !availability.canSubmit ||
      !targetValid ||
      sendingRef.current ||
      text.length === 0
    )
      return;
    const submitted = { ...entry, admissionKey: entry.admissionKey ?? createIdempotencyKey() };
    setEntry(submitted);
    sendingRef.current = true;
    setSending(true);
    void dispatch({
      type: "submit-team-round",
      input: {
        conversationId,
        text,
        idempotencyKey: submitted.admissionKey,
        ...(coordinated || target === "all" ? {} : { targetParticipantId: target }),
      },
    })
      .then((succeeded) => {
        if (succeeded && drafts.get(draftKey) === submitted) setEntry({ text: "", target });
      })
      .finally(() => {
        sendingRef.current = false;
        setSending(false);
      });
  }

  return (
    <div className={teamStyles["team-composer-dock"]} data-ui-team-composer-dock>
      <form className={teamStyles["team-composer-surface"]} data-ui-team-composer onSubmit={submit}>
        <textarea
          name="team-message"
          value={draft}
          onChange={(event) => updateDraft(event.target.value)}
          onKeyDown={(event) => submitFromKeyboard(event, submit, rendererPreferences(snapshot)?.sendKey)}
          placeholder={t(coordinated ? "messageCoordinator" : "messageGroup")}
          aria-label={t("messageTheGroup")}
          disabled={!availability.canDraft || sending}
        />
        <div className={teamStyles["team-recipient"]}>
          <AtSign size={15} aria-hidden="true" />
          {coordinated ? (
            <span>{coordinator?.displayName ?? t("coordinatorRequired")}</span>
          ) : (
            <Select
              variant="compact"
              label={t("teamRecipient")}
              value={target}
              onValueChange={(value) => setEntry({ text: draft, target: value })}
              options={[
                { value: "all", label: t("allMembers") },
                ...(!targetValid
                  ? [{ value: target, label: t("recipientUnavailable"), disabled: true }]
                  : []),
                ...(page?.participants ?? [])
                  .filter((item) => item.kind === "agent" && item.state === "active")
                  .map((item) => ({
                    value: item.participantId,
                    label: item.displayName,
                    icon: (
                      <AssistantAvatar
                        identity={item.assistant?.id ?? item.participantId}
                        avatarId={item.avatarId}
                        size={24}
                      />
                    ),
                  })),
              ]}
            />
          )}
          {page?.rounds.some((round) => round.status === "running") ? (
            <button
              type="button"
              className={teamStyles["team-stop"]}
              disabled={stopping}
              onClick={() => {
                setStopping(true);
                void Promise.all(
                  page.rounds
                    .filter((round) => round.status === "running")
                    .map((round) =>
                      dispatch({
                        type: "stop-team-round",
                        input: {
                          conversationId: page.conversation.conversationId,
                          roundId: round.roundId,
                        },
                      }),
                    ),
                ).finally(() => setStopping(false));
              }}
            >
              <CircleStop size={14} />
              {t("stopRound")}
            </button>
          ) : null}
        </div>
        <button
          type="submit"
          className={composerStyles["send-button"]}
          disabled={!availability.canSubmit || !targetValid || sending || draft.trim().length === 0}
          aria-label={t("sendToGroup")}
          title={t("sendToGroup")}
        >
          {sending ? (
            <span className={sharedStyles["spinner"]} data-ui-spinner />
          ) : (
            <ArrowUp size={18} />
          )}
        </button>
      </form>
      <div className={teamStyles["team-composer-meta"]} aria-live="polite">
        {!targetValid ? (
          <span>{t("recipientUnavailable")}</span>
        ) : !availability.canSubmit ? (
          <span>{availability.message}</span>
        ) : null}
        {targetValid && availability.modelIssue ? (
          <button type="button" onClick={onOpenModels}>
            {t(
              availability.modelIssue.kind === "missingDefault"
                ? "connectModel"
                : "configureModels",
            )}
          </button>
        ) : null}
      </div>
    </div>
  );
}

function teamComposerAvailability(
  snapshot: Snapshot,
  t: ControlsTranslator,
  target: string,
): {
  readonly canDraft: boolean;
  readonly canSubmit: boolean;
  readonly message: string;
  readonly modelIssue?: ReturnType<typeof teamModelIssue>;
} {
  const team = snapshot.team;
  const page = team.page;
  if (team.state !== "ready" || page === undefined) {
    return {
      canDraft: false,
      canSubmit: false,
      message: team.message ?? t("groupConversationUnavailable"),
    };
  }
  if (page.conversation.state !== "open") {
    return { canDraft: false, canSubmit: false, message: t("groupClosed") };
  }
  if (page.conversation.activeAgentCount === 0) {
    return { canDraft: true, canSubmit: false, message: t("addAgentBeforeSending") };
  }
  if (
    page.conversation.mode === "coordinated" &&
    page.conversation.coordinatorParticipantId === undefined
  ) {
    return {
      canDraft: true,
      canSubmit: false,
      message: t("chooseCoordinatorBeforeSending"),
    };
  }
  if (page.conversation.activeRound) {
    return { canDraft: true, canSubmit: false, message: t("waitForRound") };
  }
  const modelIssue = teamModelIssue(snapshot, target);
  if (modelIssue) {
    return {
      canDraft: true,
      canSubmit: false,
      modelIssue,
      message: t(
        modelIssue.kind === "missingDefault"
          ? "teamDefaultModelMissing"
          : modelIssue.kind === "missingModel"
            ? "teamMemberModelMissing"
            : "teamMemberCredentialMissing",
        { names: modelIssue.names },
      ),
    };
  }
  return {
    canDraft: true,
    canSubmit: true,
    message:
      page.conversation.mode === "coordinated"
        ? t("coordinatedResponse")
        : t("allAgentsMayRespond"),
  };
}

function submitFromKeyboard(
  event: ReactKeyboardEvent<HTMLTextAreaElement>,
  submit: () => void,
  preference?: "enter" | "mod-enter",
): void {
  if (!isSendKey(event, preference) || event.nativeEvent.isComposing || event.keyCode === 229) return;
  event.preventDefault();
  submit();
}

function createIdempotencyKey(): string {
  const randomUuid = globalThis.crypto?.randomUUID;
  if (randomUuid === undefined) {
    throw new Error("The browser client requires crypto.randomUUID");
  }
  return `team-round:${randomUuid.call(globalThis.crypto)}`;
}
