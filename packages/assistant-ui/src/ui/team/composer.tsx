import type { Client, DraftSkill, QueuedTeamMessage } from "../../client/contracts.js";
import type { SkillLibraryPort } from "@wanex/assistant/skills";
import { ComposerCommandList, matchingComposerCommands, navigateComposerCommands, slashToken, useComposerCommands, type ComposerCommand } from "../composer/commands.js";
import { AttachmentTray } from "../composer/controls.js";
import { SkillChip, useSkillCommands } from "../composer/skills.js";
import { roundNeedsRecovery } from "./round-activity.js";
import { isSendKey, rendererPreferences } from "../shared/renderer-preferences.js";
import { AssistantAvatar } from "../assistant-avatar/index.js";
import { teamModelIssue } from "../../application/team/model-readiness.js";
import { ArrowUp, CircleStop, Paperclip, Pencil, X } from "../icons/index.js";
import teamStyles from "./styles.module.css";
import composerStyles from "../composer/styles.module.css";
import sharedStyles from "../shared/styles.module.css";
import { useAppTranslation } from "../../i18n/provider.js";
import {
  activeMentionQuery,
  insertMention,
  matchingCandidates,
  resolveMentions,
  rebaseMentionPicks,
  type MentionCandidate,
  type MentionPicks,
} from "./mentions.js";
import {
  useEffect,
  useId,
  useLayoutEffect,
  useState,
  useRef,
  type ClipboardEvent,
  type DragEvent,
  type FormEvent,
  type KeyboardEvent as ReactKeyboardEvent,
  type ReactNode,
} from "react";
import type { Snapshot } from "../../application/model.js";
import type { DispatchActionResult } from "../shared/action.js";
import { ConversationMemory } from "../shared/conversation-memory.js";
import type { ControlsTranslator } from "../../i18n/controls.js";

export type TeamDiscussionStyle = "auto" | "sequential" | "independent";

interface TeamDraft {
  readonly skill?: DraftSkill;
  readonly text: string;
  readonly picks?: MentionPicks;
  readonly admissionKey?: string;
  readonly discussionStyle?: TeamDiscussionStyle;
  readonly queued?: readonly QueuedTeamMessage[];
}

const MAX_SUGGESTIONS = 8;
const DISCUSSION_STYLES: readonly TeamDiscussionStyle[] = ["auto", "sequential", "independent"];

export function TeamComposer({
  snapshot,
  dispatch,
  drafts,
  draftRevision: _draftRevision,
  client,
  uploading = false,
  uploadFiles,
  library,
  readConversationMemories,
  onOpenModels,
  onSubmitted,
}: {
  readonly snapshot: Snapshot;
  readonly dispatch: DispatchActionResult;
  readonly drafts: Map<string, TeamDraft>;
  readonly draftRevision?: number;
  readonly client?: Client;
  readonly uploading?: boolean;
  readonly uploadFiles?: (files: readonly File[]) => Promise<void> | void;
  readonly library?: SkillLibraryPort | undefined;
  readonly readConversationMemories?: Client["readConversationMemories"];
  readonly onOpenModels: () => void;
  readonly onSubmitted?: () => void;
}): ReactNode {
  const { t, i18n } = useAppTranslation("controls");
  const { t: commandsT } = useAppTranslation("commands");
  const draftKey = `team:${snapshot.team.conversationId}`;
  const [, renderDraft] = useState(0);
  const entry = drafts.get(draftKey) ?? { text: "" };
  const draft = entry.text;
  const discussionStyle: TeamDiscussionStyle = entry.discussionStyle ?? "auto";
  const queuedItems = entry.queued ?? [];
  const setEntry = (value: TeamDraft) => {
    drafts.set(draftKey, value);
    renderDraft((n) => n + 1);
  };
  const updateDraftFields = (patch: Partial<TeamDraft>) => {
    const current = drafts.get(draftKey) ?? { text: "" };
    setEntry({ ...current, ...patch });
  };
  const [stopping, setStopping] = useState(false);
  const [sending, setSending] = useState(false);
  const [dragActive, setDragActive] = useState(false);
  const [pausedQueueHeadId, setPausedQueueHeadId] = useState<string | undefined>();
  const dragDepth = useRef(0);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const sendingRef = useRef(false);
  const stoppingRef = useRef(false);
  const alive = useRef(true);
  useLayoutEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
    };
  }, []);
  const textareaRef = useRef<HTMLTextAreaElement>(null);
  const pendingCaret = useRef<number | undefined>(undefined);
  const beforeEdit = useRef<{ text: string; start: number; end: number } | undefined>(undefined);
  const [caret, setCaret] = useState<number>();
  const [focused, setFocused] = useState(false);
  const [composing, setComposing] = useState(false);
  const [activeIndex, setActiveIndex] = useState(0);
  const [dismissedAt, setDismissedAt] = useState<number>();
  const listboxId = useId();
  const conversationId = snapshot.team.conversationId;
  const page = snapshot.team.page;
  const coordinated = page?.conversation.mode === "coordinated";
  const members = (page?.participants ?? []).filter(
    (member) => member.kind === "agent" && member.state === "active",
  );
  const candidates: readonly MentionCandidate[] = members.map((member) => ({
    participantId: member.participantId,
    displayName: member.displayName,
  }));
  const mentions = resolveMentions(draft, candidates, entry.picks);
  const activeRounds = page?.rounds.filter((round) => round.status === "running") ?? [];
  const stoppableRounds = activeRounds.filter(
    (round) =>
      !roundNeedsRecovery(round, page?.deliveries ?? [], snapshot.team.work, page?.messages),
  );
  const needsRecovery = activeRounds.length > 0 && stoppableRounds.length === 0;
  const availability = teamComposerAvailability(snapshot, t, mentions.participantIds, needsRecovery);
  const stagedAttachments =
    snapshot.view.selection?.kind === "team" &&
    snapshot.view.selection.conversationId === conversationId
      ? snapshot.view.conversationAttachments
      : [];
  const canAttach =
    uploadFiles !== undefined &&
    client !== undefined &&
    snapshot.view.conversationAttachmentCanUpload === true &&
    snapshot.team.state === "ready" &&
    page?.conversation.state === "open";
  const query =
    caret === undefined || composing ? undefined : activeMentionQuery(draft, caret);
  const suggestions =
    focused && query !== undefined && query.start !== dismissedAt
      ? matchingCandidates(candidates, query.query).slice(0, MAX_SUGGESTIONS)
      : [];
  const open = suggestions.length > 0;
  const active = Math.min(activeIndex, Math.max(0, suggestions.length - 1));
  const recipientIds =
    mentions.participantIds.length > 0
      ? mentions.participantIds
      : members
          .filter(
            (member) =>
              !coordinated || member.participantId === page?.conversation.coordinatorParticipantId,
          )
          .map((member) => member.participantId);
  const recipientNames = recipientIds.map(
    (id) => members.find((member) => member.participantId === id)?.displayName ?? id,
  );
  const slash = useComposerCommands(draftKey);
  const token = slashToken(draft, caret ?? draft.length);
  const showSlash = focused && slash.visible && !!token && !composing && !open;
  const targets = members
    .filter(
      (member) =>
        member.assistant &&
        (!mentions.participantIds.length || mentions.participantIds.includes(member.participantId)),
    )
    .map((member) => ({
      assistantId: member.assistant!.id,
      participantId: member.participantId,
      member: member.displayName,
      ...(member.sessionId ? { sessionId: member.sessionId } : {}),
    }));
  const skills = useSkillCommands(
    library,
    targets,
    showSlash && (availability.canSubmit || availability.canQueue),
    (skill) => {
      if (!token || !skill.member || !skill.participantId) return;
      const insertRecipient = mentions.participantIds.length === 0;
      const prefix = insertRecipient ? `@${skill.member} ` : "";
      const text = draft.slice(0, token.start) + prefix + draft.slice(token.end);
      const position = token.start + prefix.length;
      const picks = rebaseMentionPicks(draft, text, entry.picks, position, {
        start: token.start,
        end: token.end,
      });
      updateDraftFields({
        text,
        skill,
        picks: insertRecipient
          ? [
              ...picks,
              {
                start: token.start,
                end: position - 1,
                displayName: skill.member,
                participantId: skill.participantId,
              },
            ]
          : picks,
      });
      pendingCaret.current = position;
      setCaret(position);
      textareaRef.current?.focus();
    },
    token?.token,
  );
  const commands: ComposerCommand[] = [...skills.commands];
  if (stoppableRounds.length && !stopping && token?.token === draft)
    commands.unshift({
      id: "stop",
      slash: "/stop",
      title: t(coordinated ? "stopRound" : "endDiscussion"),
      description: t(coordinated ? "stopRound" : "endDiscussion"),
      icon: <CircleStop size={16} />,
      select: () => {
        updateDraftFields({ text: "" });
        stopRound();
      },
    });
  const matches = showSlash && token ? matchingComposerCommands(token.token, commands) : [];
  const slashIndex = Math.min(slash.activeIndex, Math.max(0, matches.length - 1));
  const validSkill = !entry.skill || mentions.participantIds.includes(entry.skill.participantId ?? "");
  const hasContent = draft.trim().length > 0 || stagedAttachments.length > 0;
  const canSendNow =
    matches.length === 0 &&
    !skills.loading &&
    !uploading &&
    validSkill &&
    availability.canSubmit &&
    !mentions.invalid &&
    mentions.ambiguous.length === 0 &&
    hasContent;
  const canQueueNow =
    matches.length === 0 &&
    !skills.loading &&
    !uploading &&
    validSkill &&
    availability.canQueue &&
    !mentions.invalid &&
    mentions.ambiguous.length === 0 &&
    hasContent;
  const canSubmitOrQueue = canSendNow || canQueueNow;
  const showDiscussionStyle = !coordinated && members.length > 1;

  useLayoutEffect(() => {
    const next = pendingCaret.current;
    if (next === undefined || textareaRef.current === null) return;
    pendingCaret.current = undefined;
    textareaRef.current.setSelectionRange(next, next);
  });
  useLayoutEffect(() => {
    if (open)
      document.getElementById(`${listboxId}-${active}`)?.scrollIntoView?.({ block: "nearest" });
  }, [open, active, listboxId, query?.query]);

  // Auto-dispatch the next queued group message once the active round finishes.
  const headQueued = queuedItems[0];
  useEffect(() => {
    if (
      conversationId === undefined ||
      headQueued === undefined ||
      !availability.canSubmit ||
      sendingRef.current ||
      pausedQueueHeadId === headQueued.id
    ) {
      return;
    }
    const item = headQueued;
    sendingRef.current = true;
    setSending(true);
    const current = drafts.get(draftKey) ?? { text: "" };
    setEntry({
      ...current,
      queued: (current.queued ?? []).filter((candidate) => candidate.id !== item.id),
    });
    void dispatch({
      type: "submit-team-round",
      input: {
        conversationId,
        text: item.text,
        ...(item.skill?.participantId
          ? {
              skill: {
                id: item.skill.id,
                hash: item.skill.hash,
                participantId: item.skill.participantId,
              },
            }
          : {}),
        ...(item.mentions === undefined ? {} : { mentions: item.mentions }),
        ...(item.targetParticipantIds && item.targetParticipantIds.length > 0
          ? { targetParticipantIds: item.targetParticipantIds }
          : {}),
        ...(item.attachmentResourceIds && item.attachmentResourceIds.length > 0
          ? { attachmentResourceIds: item.attachmentResourceIds }
          : {}),
        ...(!coordinated && item.discussionStyle && item.discussionStyle !== "auto"
          ? { discussionStyle: item.discussionStyle }
          : {}),
        idempotencyKey: item.id,
      },
    })
      .then((result) => {
        if (result?.ok === true) {
          if (alive.current) {
            setPausedQueueHeadId(undefined);
            onSubmitted?.();
          }
          return;
        }
        // Restore failed queued item to the head without dropping user text.
        const latest = drafts.get(draftKey) ?? { text: "" };
        if (!(latest.queued ?? []).some((candidate) => candidate.id === item.id)) {
          drafts.set(draftKey, { ...latest, queued: [item, ...(latest.queued ?? [])] });
        }
        if (alive.current) {
          setPausedQueueHeadId(item.id);
          renderDraft((n) => n + 1);
        }
      })
      .catch(() => {
        const latest = drafts.get(draftKey) ?? { text: "" };
        if (!(latest.queued ?? []).some((candidate) => candidate.id === item.id)) {
          drafts.set(draftKey, { ...latest, queued: [item, ...(latest.queued ?? [])] });
        }
        if (alive.current) {
          setPausedQueueHeadId(item.id);
          renderDraft((n) => n + 1);
        }
      })
      .finally(() => {
        sendingRef.current = false;
        if (alive.current) setSending(false);
      });
  }, [availability.canSubmit, conversationId, coordinated, dispatch, draftKey, drafts, headQueued, onSubmitted, pausedQueueHeadId]);

  function trackCaret(textarea: HTMLTextAreaElement): void {
    const position = textarea.selectionStart;
    setCaret(position);
    if (activeMentionQuery(textarea.value, position) === undefined) setDismissedAt(undefined);
  }

  function updateDraft(textarea: HTMLTextAreaElement): void {
    const selection = beforeEdit.current?.text === draft ? beforeEdit.current : undefined;
    beforeEdit.current = undefined;
    const picks = rebaseMentionPicks(
      draft,
      textarea.value,
      entry.picks,
      textarea.selectionStart,
      selection,
    );
    const keepSkill =
      entry.skill?.participantId &&
      resolveMentions(textarea.value, candidates, picks).participantIds.includes(
        entry.skill.participantId,
      );
    const next: TeamDraft = {
      text: textarea.value,
      picks,
      ...(keepSkill ? { skill: entry.skill! } : {}),
      ...(entry.discussionStyle === undefined ? {} : { discussionStyle: entry.discussionStyle }),
      ...(entry.queued === undefined ? {} : { queued: entry.queued }),
    };
    setEntry(next);
    slash.reset();
    if (textarea.value !== draft) setDismissedAt(undefined);
    setActiveIndex(0);
    trackCaret(textarea);
  }

  function choose(candidate: MentionCandidate): void {
    const textarea = textareaRef.current;
    if (textarea === null || query === undefined) return;
    const next = insertMention(draft, query, textarea.selectionStart, candidate.displayName);
    updateDraftFields({
      ...(entry.skill ? { skill: entry.skill } : {}),
      text: next.text,
      picks: [
        ...rebaseMentionPicks(draft, next.text, entry.picks, next.caret, {
          start: query.start,
          end: textarea.selectionStart,
        }),
        { start: query.start, end: query.start + candidate.displayName.length + 1, ...candidate },
      ].sort((a, b) => a.start - b.start),
    });
    pendingCaret.current = next.caret;
    setCaret(next.caret);
    setActiveIndex(0);
    textarea.focus();
  }

  function onKeyDown(event: ReactKeyboardEvent<HTMLTextAreaElement>): void {
    const imeActive = composing || event.nativeEvent.isComposing || event.keyCode === 229;
    if (imeActive) return;
    if (navigateComposerCommands(event, matches, slash, slashIndex, (item) => item.select()))
      return;
    if (!open && query !== undefined && dismissedAt === query.start && event.key === "ArrowDown") {
      event.preventDefault();
      setDismissedAt(undefined);
      setActiveIndex(0);
      return;
    }
    if (open && !imeActive) {
      if (event.key === "ArrowDown" || event.key === "ArrowUp") {
        event.preventDefault();
        const step = event.key === "ArrowDown" ? 1 : suggestions.length - 1;
        setActiveIndex((active + step) % suggestions.length);
        return;
      }
      if ((event.key === "Enter" || event.key === "Tab") && !event.shiftKey) {
        event.preventDefault();
        choose(suggestions[active]!);
        return;
      }
      if (event.key === "Escape") {
        event.preventDefault();
        event.stopPropagation();
        setDismissedAt(query!.start);
        return;
      }
    }
    submitFromKeyboard(event, submit, rendererPreferences(snapshot)?.sendKey);
  }

  function stopRound() {
    if (!page || stoppingRef.current) return;
    stoppingRef.current = true;
    setStopping(true);
    void Promise.all(
      stoppableRounds.map((round) =>
        dispatch({
          type: "stop-team-round",
          input: { conversationId: page.conversation.conversationId, roundId: round.roundId },
        }),
      ),
    )
      .catch(() => {
        /* Dispatch owns action feedback. */
      })
      .finally(() => {
        stoppingRef.current = false;
        if (alive.current) setStopping(false);
      });
  }

  function removeQueued(id: string): void {
    const current = drafts.get(draftKey) ?? { text: "" };
    setEntry({
      ...current,
      queued: (current.queued ?? []).filter((item) => item.id !== id),
    });
    if (pausedQueueHeadId === id) setPausedQueueHeadId(undefined);
  }

  function editQueued(item: QueuedTeamMessage): void {
    const current = drafts.get(draftKey) ?? { text: "" };
    const remaining = (current.queued ?? []).filter((candidate) => candidate.id !== item.id);
    setEntry({
      text: item.text,
      ...(item.skill ? { skill: item.skill } : {}),
      ...(item.picks ? { picks: item.picks } : {}),
      ...(item.discussionStyle ? { discussionStyle: item.discussionStyle } : {}),
      ...(remaining.length > 0 ? { queued: remaining } : {}),
    });
    if (pausedQueueHeadId === item.id) setPausedQueueHeadId(undefined);
    textareaRef.current?.focus();
  }

  function submit(event?: FormEvent<HTMLFormElement>): void {
    event?.preventDefault();
    const text = draft;
    if (conversationId === undefined || !canSubmitOrQueue || sendingRef.current) return;
    const attachmentIds = stagedAttachments.map((item) => item.resourceId);

    // Queue follow-up when a round is currently running.
    if (availability.canQueue && !availability.canSubmit) {
      const queuedMessage: QueuedTeamMessage = {
        id: entry.admissionKey ?? createIdempotencyKey(),
        text,
        ...(entry.skill ? { skill: entry.skill } : {}),
        ...(entry.picks ? { picks: entry.picks } : {}),
        ...(mentions.mentions.length > 0 ? { mentions: mentions.mentions } : {}),
        ...(mentions.participantIds.length > 0
          ? { targetParticipantIds: mentions.participantIds }
          : {}),
        ...(attachmentIds.length > 0
          ? { attachmentResourceIds: attachmentIds, attachmentCount: attachmentIds.length }
          : {}),
        ...(!coordinated && discussionStyle !== "auto" ? { discussionStyle } : {}),
      };
      const current = drafts.get(draftKey) ?? { text: "" };
      setEntry({
        text: "",
        ...(current.discussionStyle === undefined
          ? {}
          : { discussionStyle: current.discussionStyle }),
        queued: [...(current.queued ?? []), queuedMessage],
      });
      setPausedQueueHeadId(undefined);
      // Clear staged attachment drafts so the user can prepare distinct attachments for later items.
      for (const resourceId of attachmentIds) {
        void dispatch({ type: "remove-conversation-attachment", input: { resourceId } });
      }
      return;
    }

    const submitted: TeamDraft = {
      ...entry,
      admissionKey: entry.admissionKey ?? createIdempotencyKey(),
    };
    setEntry(submitted);
    sendingRef.current = true;
    setSending(true);
    void dispatch({
      type: "submit-team-round",
      input: {
        conversationId,
        text,
        ...(entry.skill?.participantId
          ? {
              skill: {
                id: entry.skill.id,
                hash: entry.skill.hash,
                participantId: entry.skill.participantId,
              },
            }
          : {}),
        ...(mentions.mentions.length > 0 ? { mentions: mentions.mentions } : {}),
        idempotencyKey: submitted.admissionKey!,
        ...(mentions.participantIds.length > 0
          ? { targetParticipantIds: mentions.participantIds }
          : {}),
        ...(attachmentIds.length > 0 ? { attachmentResourceIds: attachmentIds } : {}),
        ...(!coordinated && discussionStyle !== "auto" ? { discussionStyle } : {}),
      },
    })
      .then((result) => {
        const succeeded = result?.ok === true;
        if (succeeded && drafts.get(draftKey) === submitted) {
          drafts.set(draftKey, {
            text: "",
            ...(submitted.discussionStyle === undefined
              ? {}
              : { discussionStyle: submitted.discussionStyle }),
            ...(submitted.queued === undefined ? {} : { queued: submitted.queued }),
          });
          if (alive.current) renderDraft((value) => value + 1);
        }
        if (succeeded && alive.current) onSubmitted?.();
      })
      .catch(() => {
        /* Dispatch owns safe action feedback; retain the exact draft for retry. */
      })
      .finally(() => {
        sendingRef.current = false;
        if (alive.current) setSending(false);
      });
  }

  function handlePaste(event: ClipboardEvent<HTMLElement>): void {
    if (!canAttach || uploadFiles === undefined) return;
    const files = Array.from(event.clipboardData.files);
    if (files.length === 0) return;
    event.preventDefault();
    void uploadFiles(files);
  }

  function handleDrop(event: DragEvent<HTMLElement>): void {
    dragDepth.current = 0;
    setDragActive(false);
    if (!canAttach || uploadFiles === undefined) return;
    const files = Array.from(event.dataTransfer.files);
    if (files.length === 0) return;
    event.preventDefault();
    void uploadFiles(files);
  }

  return (
    <div
      className={teamStyles["team-composer-dock"]}
      data-ui-team-composer-dock
      data-ui-drag-active={dragActive ? "true" : undefined}
      onPaste={handlePaste}
      onDragEnter={(event) => {
        if (!canAttach || !event.dataTransfer.types.includes("Files")) return;
        dragDepth.current += 1;
        setDragActive(true);
      }}
      onDragOver={(event) => {
        if (canAttach && event.dataTransfer.types.includes("Files")) event.preventDefault();
      }}
      onDragLeave={(event) => {
        if (!event.dataTransfer.types.includes("Files")) return;
        dragDepth.current = Math.max(0, dragDepth.current - 1);
        if (dragDepth.current === 0) setDragActive(false);
      }}
      onDrop={handleDrop}
    >
      {queuedItems.length > 0 ? (
        <div className={teamStyles["team-queue"]} data-ui-team-queue role="region" aria-label={t("queuedForGroup")}>
          <div className={teamStyles["team-queue-header"]}>
            <span>{t("queuedForGroup")}</span>
            <small>{queuedItems.length}</small>
          </div>
          <ul className={teamStyles["team-queue-list"]}>
            {queuedItems.map((item) => (
              <li key={item.id} className={teamStyles["team-queue-item"]} data-ui-team-queued-item={item.id}>
                <span className={teamStyles["team-queue-text"]}>
                  {item.text.trim() ||
                    (item.attachmentCount
                      ? t("attachmentCount", { count: item.attachmentCount })
                      : "")}
                </span>
                {item.attachmentCount ? (
                  <small className={teamStyles["team-queue-badge"]}>
                    <Paperclip size={11} aria-hidden="true" />
                    {item.attachmentCount}
                  </small>
                ) : null}
                <div className={teamStyles["team-queue-actions"]}>
                  <button
                    type="button"
                    data-ui-team-queue-edit={item.id}
                    aria-label={t("editQueued")}
                    title={t("editQueued")}
                    onClick={() => editQueued(item)}
                  >
                    <Pencil size={13} aria-hidden="true" />
                  </button>
                  <button
                    type="button"
                    data-ui-team-queue-remove={item.id}
                    aria-label={t("removeQueued")}
                    title={t("removeQueued")}
                    onClick={() => removeQueued(item.id)}
                  >
                    <X size={13} aria-hidden="true" />
                  </button>
                </div>
              </li>
            ))}
          </ul>
        </div>
      ) : null}
      <form
        className={teamStyles["team-composer-surface"]}
        data-ui-team-composer
        data-ui-team-composer-mode={availability.canQueue && !availability.canSubmit ? "queue" : "submit"}
        onSubmit={submit}
      >
        {conversationId && readConversationMemories ? (
          <ConversationMemory
            read={readConversationMemories}
            id={conversationId}
            group
            dispatch={dispatch}
            activity={
              page?.rounds
                .slice(0, 2)
                .map((round) => `${round.roundId}:${round.status}`)
                .join("/") ?? ""
            }
          />
        ) : null}
        {client !== undefined && stagedAttachments.length > 0 ? (
          <div className={teamStyles["team-attachments"]}>
            <AttachmentTray
              snapshot={snapshot}
              client={client}
              busy={uploading}
              dispatch={async (action) => (await dispatch(action))?.ok === true}
            />
          </div>
        ) : null}
        {open ? (
          <div
            id={listboxId}
            role="listbox"
            aria-label={t("mentionMembers")}
            className={teamStyles["team-mentions"]}
            data-open
            data-side="top"
            data-ui-team-mentions
          >
            <div className={teamStyles["team-mention-heading"]} aria-hidden="true">
              {t("mentionMembers")}
            </div>
            {suggestions.map((candidate, index) => {
              const member = members.find(
                (item) => item.participantId === candidate.participantId,
              )!;
              return (
                <div
                  key={candidate.participantId}
                  id={`${listboxId}-${index}`}
                  role="option"
                  aria-selected={index === active}
                  className={teamStyles["team-mention"]}
                  data-ui-team-mention={candidate.participantId}
                  onPointerDown={(event) => event.preventDefault()}
                  onMouseEnter={() => setActiveIndex(index)}
                  onClick={() => choose(candidate)}
                >
                  <AssistantAvatar
                    identity={member.assistant?.id ?? member.participantId}
                    avatarId={
                      member.avatarId ??
                      page?.assistants.find(
                        (assistant) => assistant.id === member.assistant?.id,
                      )?.avatarId
                    }
                    size={24}
                  />
                  <span className={teamStyles["team-mention-label"]}>{candidate.displayName}</span>
                  {member.participantId === page?.conversation.coordinatorParticipantId ? (
                    <small>{t("coordinator")}</small>
                  ) : null}
                </div>
              );
            })}
          </div>
        ) : null}
        {entry.skill ? (
          <SkillChip
            skill={entry.skill}
            remove={() => {
              const current = drafts.get(draftKey) ?? { text: "" };
              const next: TeamDraft = {
                text: current.text,
                ...(current.picks ? { picks: current.picks } : {}),
                ...(current.discussionStyle ? { discussionStyle: current.discussionStyle } : {}),
                ...(current.queued ? { queued: current.queued } : {}),
              };
              setEntry(next);
              textareaRef.current?.focus();
            }}
          />
        ) : null}
        {skills.failed && showSlash ? (
          <small role="status">{commandsT("skillLoadFailed")}</small>
        ) : null}
        <ComposerCommandList
          anchor={textareaRef}
          commands={matches}
          state={slash}
          index={slashIndex}
          select={(item) => item.select()}
        />
        <textarea
          ref={textareaRef}
          name="team-message"
          value={draft}
          onChange={(event) => updateDraft(event.currentTarget)}
          onBeforeInput={(event) => {
            const node = event.currentTarget;
            beforeEdit.current = {
              text: node.value,
              start: node.selectionStart,
              end: node.selectionEnd,
            };
          }}
          onSelect={(event) => trackCaret(event.currentTarget)}
          onFocus={(event) => {
            slash.focus();
            setFocused(true);
            trackCaret(event.currentTarget);
          }}
          onBlur={() => {
            slash.blur();
            setFocused(false);
          }}
          onCompositionStart={() => setComposing(true)}
          onCompositionEnd={(event) => {
            setComposing(false);
            trackCaret(event.currentTarget);
          }}
          onKeyDown={onKeyDown}
          placeholder={t(coordinated ? "messageCoordinatorMention" : "messageGroupMention")}
          aria-label={t("messageTheGroup")}
          aria-autocomplete="list"
          aria-expanded={open || matches.length > 0}
          aria-controls={open ? listboxId : matches.length ? slash.listId : undefined}
          aria-activedescendant={
            open
              ? `${listboxId}-${active}`
              : matches.length
                ? `${slash.listId}-${slashIndex}`
                : undefined
          }
          disabled={!availability.canDraft || sending}
        />
        <div className={teamStyles["team-composer-toolbar"]}>
          <div className={teamStyles["team-composer-tools"]}>
            {canAttach && uploadFiles !== undefined ? (
              <>
                <input
                  ref={fileInputRef}
                  type="file"
                  multiple
                  hidden
                  onChange={(event) => {
                    const files = Array.from(event.currentTarget.files ?? []);
                    event.currentTarget.value = "";
                    if (files.length > 0) void uploadFiles(files);
                  }}
                />
                <button
                  type="button"
                  className={teamStyles["team-attach"]}
                  data-ui-team-attach
                  aria-label={t("addFiles")}
                  title={t("addFiles")}
                  disabled={uploading || sending}
                  onClick={() => fileInputRef.current?.click()}
                >
                  <Paperclip size={15} aria-hidden="true" />
                </button>
              </>
            ) : null}
            {showDiscussionStyle ? (
              <div
                className={teamStyles["team-style-switch"]}
                role="radiogroup"
                aria-label={t("discussionStyle.label")}
                data-ui-team-discussion-style={discussionStyle}
              >
                {DISCUSSION_STYLES.map((style) => (
                  <button
                    key={style}
                    type="button"
                    role="radio"
                    aria-checked={discussionStyle === style}
                    data-ui-discussion-style-option={style}
                    disabled={sending}
                    onClick={() => updateDraftFields({ discussionStyle: style })}
                  >
                    {t(`discussionStyle.${style}`)}
                  </button>
                ))}
              </div>
            ) : null}
            {stoppableRounds.length > 0 && page ? (
              <button
                type="button"
                className={teamStyles["team-stop"]}
                disabled={stopping}
                onClick={stopRound}
              >
                <CircleStop size={14} />
                {t(coordinated ? "stopRound" : "endDiscussion")}
              </button>
            ) : null}
          </div>
          <button
            type="submit"
            className={composerStyles["send-button"]}
            disabled={!canSubmitOrQueue || sending}
            aria-label={t(availability.canQueue && !availability.canSubmit ? "queueForGroup" : "sendToGroup")}
            title={t(availability.canQueue && !availability.canSubmit ? "queueForGroup" : "sendToGroup")}
          >
            {sending ? (
              <span className={sharedStyles["spinner"]} data-ui-spinner />
            ) : (
              <ArrowUp size={18} />
            )}
          </button>
        </div>
      </form>
      {snapshot.team.state === "ready" ? (
        <div className={teamStyles["team-composer-meta"]} aria-live="polite">
          {mentions.invalid ? (
            <span>{t("mentionChanged")}</span>
          ) : mentions.ambiguous.length > 0 ? (
            <span>{t("mentionAmbiguous", { names: mentions.ambiguous.join(", ") })}</span>
          ) : !availability.canSubmit ? (
            <span>{availability.message}</span>
          ) : recipientNames.length > 0 && (coordinated || mentions.participantIds.length > 0) ? (
            <span data-ui-team-recipients>
              {t("sendingTo", {
                names: new Intl.ListFormat(i18n.language, { type: "conjunction" }).format(
                  recipientNames,
                ),
              })}
            </span>
          ) : null}
          {availability.modelIssue ? (
            <button type="button" onClick={onOpenModels}>
              {t(
                availability.modelIssue.kind === "missingDefault"
                  ? "connectModel"
                  : "configureModels",
              )}
            </button>
          ) : null}
        </div>
      ) : null}
    </div>
  );
}

function teamComposerAvailability(
  snapshot: Snapshot,
  t: ControlsTranslator,
  mentioned: readonly string[],
  needsRecovery: boolean,
): {
  readonly canDraft: boolean;
  readonly canSubmit: boolean;
  readonly canQueue: boolean;
  readonly message: string;
  readonly modelIssue?: ReturnType<typeof teamModelIssue>;
} {
  const team = snapshot.team;
  const page = team.page;
  if (team.state !== "ready" || page === undefined) {
    return {
      canDraft: false,
      canSubmit: false,
      canQueue: false,
      message: team.message ?? t("groupConversationUnavailable"),
    };
  }
  if (page.conversation.state !== "open") {
    return { canDraft: false, canSubmit: false, canQueue: false, message: t("groupClosed") };
  }
  if (page.conversation.activeAgentCount === 0) {
    return { canDraft: true, canSubmit: false, canQueue: false, message: t("addAgentBeforeSending") };
  }
  if (
    page.conversation.mode === "coordinated" &&
    page.conversation.coordinatorParticipantId === undefined
  ) {
    return {
      canDraft: true,
      canSubmit: false,
      canQueue: false,
      message: t("chooseCoordinatorBeforeSending"),
    };
  }
  const modelIssue = teamModelIssue(snapshot, mentioned);
  if (page.conversation.activeRound) {
    if (needsRecovery) {
      return {
        canDraft: true,
        canSubmit: false,
        canQueue: false,
        message: t("groupRoundNeedsRecovery"),
      };
    }
    return {
      canDraft: true,
      canSubmit: false,
      canQueue: modelIssue === undefined,
      message: t("waitForRound"),
    };
  }
  if (modelIssue) {
    return {
      canDraft: true,
      canSubmit: false,
      canQueue: false,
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
    canQueue: false,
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
