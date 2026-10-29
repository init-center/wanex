import { AssistantAvatar } from "../assistant-avatar/index.js";
import { useRef, useState, type ReactNode } from "react";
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
}: {
  readonly snapshot: Snapshot;
  readonly dispatch: DispatchAction;
  readonly busy: boolean;
}): ReactNode {
  const { t } = useAppTranslation("assistants");
  const [id, setId] = useState("");
  const [pending, setPending] = useState(false);
  const pendingRef = useRef(false);
  const admission = useRef<{ body: string; key: string } | undefined>(undefined);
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
      className={styles["team-member-form"]}
      data-ui-team-member-form
      onSubmit={(event) => {
        event.preventDefault();
        if (busy || pendingRef.current || full || !selected) return;
        const body = JSON.stringify([selected.id, selected.revision]);
        if (admission.current?.body !== body)
          admission.current = { body, key: `team-member:${crypto.randomUUID()}` };
        pendingRef.current = true;
        setPending(true);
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
            if (ok) {
              setId("");
              admission.current = undefined;
            }
          })
          .finally(() => {
            pendingRef.current = false;
            setPending(false);
          });
      }}
    >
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
            icon: <AssistantAvatar identity={profile.id} avatarId={profile.avatarId} size={24} />,
          })),
        ]}
      />
      <p className={styles["team-member-hint"]}>{t("publicHistory")}</p>
      <button
        className={buttons.button}
        type="submit"
        disabled={busy || pending || full || !selected}
      >
        <Plus size={15} />
        {t(full ? "memberLimit" : "addMembers")}
      </button>
    </form>
  );
}
