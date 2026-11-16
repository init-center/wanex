import { AssistantAvatar } from "../assistant-avatar/index.js";
import { useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { Plus } from "../icons/index.js";
import type { Snapshot } from "../../application/model.js";
import type { DispatchAction } from "../shared/action.js";
import { Select } from "../primitives/select.js";
import { useAppTranslation } from "../../i18n/provider.js";
import styles from "./styles.module.css";
import buttons from "../primitives/styles.module.css";

export function TeamMemberForm({
  snapshot,
  dispatch,
  busy,
  open,
  onClose,
  onManageAssistants,
}: {
  readonly snapshot: Snapshot;
  readonly dispatch: DispatchAction;
  readonly busy: boolean;
  readonly open: boolean;
  readonly onClose: () => void;
  readonly onManageAssistants?: () => void;
}): ReactNode {
  const { t } = useAppTranslation("assistants");
  const { t: controlsText } = useAppTranslation("controls");
  const [id, setId] = useState("");
  const [pending, setPending] = useState(false);
  const [failed, setFailed] = useState(false);
  const live = useRef(false);
  const pendingRef = useRef(false);
  const admission = useRef<{ body: string; key: string } | undefined>(undefined);
  const form = useRef<HTMLFormElement>(null);
  useLayoutEffect(() => { live.current = true; return () => { live.current = false; }; }, []);
  useLayoutEffect(() => {
    if (open)
      form.current
        ?.querySelector<HTMLElement>(
          '[role="combobox"]:not(:disabled), [data-ui-manage-assistants], [data-ui-cancel-member]',
        )
        ?.focus({ preventScroll: true });
  }, [open]);
  const page = snapshot.team.page!;
  const active = page.participants.filter(
    (member) => member.kind === "agent" && member.state !== "left",
  );
  const full = active.length >= 8;
  const choices = page.assistants.filter(
    (profile) => !profile.archived && !active.some((member) => member.assistant?.id === profile.id),
  );
  const selected = choices.find((profile) => profile.id === id);
  return (
    <form
      ref={form}
      className={styles["team-member-form"]}
      data-ui-team-member-form
      onSubmit={(event) => {
        event.preventDefault();
        if (!open || busy || pendingRef.current || full || !selected) return;
        const body = JSON.stringify([selected.id, selected.revision]);
        if (admission.current?.body !== body)
          admission.current = { body, key: `team-member:${crypto.randomUUID()}` };
        pendingRef.current = true;
        setPending(true);
        setFailed(false);
        void dispatch({
          type: "add-team-participant",
          input: {
            conversationId: page.conversation.conversationId,
            assistantId: selected.id,
            expectedRevision: selected.revision,
            idempotencyKey: admission.current.key,
          },
        })
          .then((ok) => {
            if (!live.current) return;
            if (ok) {
              setId("");
              admission.current = undefined;
              onClose();
            } else setFailed(true);
          })
          .catch(() => { if (live.current) setFailed(true); })
          .finally(() => {
            pendingRef.current = false;
            if (live.current) setPending(false);
          });
      }}
    >
      {full || !choices.length ? (
        <div className={styles["team-member-empty"]}>
          <p>
            {t(
              full
                ? "memberLimitReached"
                : page.assistants.some((profile) => !profile.archived)
                  ? "allAssistantsAdded"
                  : "noAvailableAssistants",
            )}
          </p>
          {full || onManageAssistants === undefined ? null : (
            <button
              type="button"
              className={buttons.button}
              data-variant="quiet"
              data-size="compact"
              data-ui-manage-assistants
              onClick={onManageAssistants}
            >
              {t("manageAssistants")}
            </button>
          )}
        </div>
      ) : (
        <>
          <Select
            label={t("chooseMembers")}
            value={id || "none"}
            disabled={busy || pending || full || !choices.length}
            onValueChange={(value) => setId(value === "none" ? "" : value)}
            options={[
              { value: "none", label: t("chooseMembers") },
              ...choices.map((profile) => ({
                value: profile.id,
                label: profile.name,
                icon: (
                  <AssistantAvatar identity={profile.id} avatarId={profile.avatarId} size={24} />
                ),
              })),
            ]}
          />
          <p className={styles["team-member-hint"]}>{t("publicHistory")}</p>
        </>
      )}
      {failed ? <p role="alert" className={styles["team-coordinator-error"]}>{controlsText("groupActionFailed")}</p> : null}
      <div className={styles["team-project-actions"]}>
        <button
          type="button"
          className={buttons.button}
          data-variant="quiet"
          data-size="compact"
          data-ui-cancel-member
          disabled={busy || pending}
          onClick={onClose}
        >
          {t("cancel")}
        </button>
        {full || !choices.length ? null : (
          <button
            className={buttons.button}
            type="submit"
            data-variant="primary"
            data-size="compact"
            disabled={busy || pending || full || !selected}
          >
            <Plus size={15} />
            {t(full ? "memberLimit" : "addMembers")}
          </button>
        )}
      </div>
    </form>
  );
}
