import { useState } from "react";
import { createRoot } from "react-dom/client";
import { ASSISTANT_AVATAR_IDS, type AssistantAvatarId } from "../../../assistant/src/assistants.js";
import type {
  Snapshot,
  ConversationViewModel,
} from "../../../../packages/assistant-ui/src/application/model.js";
import type { Client } from "../../../../packages/assistant-ui/src/client/contracts.js";
import { AppLanguageProvider } from "../../../../packages/assistant-ui/src/i18n/provider.js";
import { PortalContainerProvider } from "../../../../packages/assistant-ui/src/ui/primitives/portal.js";
import { AssistantAvatar } from "../../../../packages/assistant-ui/src/ui/assistant-avatar/index.js";
import { AssistantAvatarPicker } from "../../../../packages/assistant-ui/src/ui/assistant-avatar/picker.js";
import { TeamMemberActivity } from "../../../../packages/assistant-ui/src/ui/team/member-activity.js";
import shell from "../../../../packages/assistant-ui/src/ui/shell/styles.module.css";
import "../../../../packages/assistant-ui/src/assets/styles.css";
import "./fixture.css";

function Fixture() {
  const [container, setContainer] = useState<HTMLDivElement | null>(null);
  const [avatarId, setAvatarId] = useState<AssistantAvatarId>("pearl");
  const [state, setState] = useState<ConversationViewModel["state"]>("running");
  const [text, setText] = useState("Reviewing our shared proposal.");
  const [show, setShow] = useState(true);
  const params = new URLSearchParams(location.search),
    locale = params.get("locale") === "zh-CN" ? "zh-CN" : "en";
  if (params.has("artwork")) {
    return (
      <div className={shell.shell} data-theme={params.get("theme") ?? "light"}>
        <main className="avatar-motion-fixture">
          <h1>SVG / React</h1>
          {ASSISTANT_AVATAR_IDS.map((id) => (
            <section className="avatar-artwork-row" key={id} data-artwork-row={id}>
              <span>{id}</span>
              {([24, 32, 48, 54, 64, 76] as const).map((size) => (
                <div className="avatar-artwork-pair" key={size} data-artwork-size={size}>
                  <AssistantAvatar identity={id} avatarId={id} size={size} motion="static" />
                  <img src={`/original/${id}.svg`} width={size} height={size} alt="" />
                </div>
              ))}
            </section>
          ))}
        </main>
      </div>
    );
  }
  const terminal = ["succeeded", "failed", "cancelled"].includes(state);
  const conversation = {
    state,
    sessionId: "session_a",
    operationId: "operation_a",
    historyRows: [],
    operation: {
      state,
      createdAt: Date.now() - 1000,
      capabilities: { terminal },
      transcript: { rows: [] },
    },
    transientAssistant: { phase: "text", parts: [{ type: "text", text }] },
  } as unknown as ConversationViewModel;
  const snapshot = {
    workspaceFolders: { ok: false },
    team: {
      page: {
        participants: [
          { participantId: "writer", displayName: "Writer", assistant: { id: "assistant_writer" } },
        ],
      },
    },
  } as unknown as Snapshot;
  const member = {
    participantId: "writer",
    displayName: "Writer",
    turnId: "turn_a",
    avatarId,
    conversation,
  } as NonNullable<Snapshot["team"]["work"]>[number];
  return (
    <AppLanguageProvider locale={locale}>
      <div
        ref={setContainer}
        className={shell.shell}
        data-ui-assistant-shell
        data-theme={params.get("theme") ?? "light"}
      >
        <PortalContainerProvider value={container}>
          <main className="avatar-motion-fixture">
            <h1>{locale === "zh-CN" ? "助手头像" : "Assistant portraits"}</h1>
            <section className="avatar-motion-catalog" aria-label="Portraits">
              {ASSISTANT_AVATAR_IDS.map((id) => (
                <button
                  key={id}
                  data-character={id}
                  onClick={() => setAvatarId(id)}
                  aria-label={id}
                >
                  <AssistantAvatar identity={id} avatarId={id} size={64} />
                  <span>{id}</span>
                </button>
              ))}
            </section>
            <section className="avatar-motion-profile">
              <AssistantAvatarPicker
                identity="assistant_writer"
                avatarId={avatarId}
                disabled={false}
                onChange={setAvatarId}
              />
              <label>
                Draft
                <input data-draft defaultValue="Preserve this draft" />
              </label>
            </section>
            <section className="avatar-motion-controls">
              <label>
                State
                <select
                  data-state
                  value={state}
                  onChange={(event) => setState(event.target.value as typeof state)}
                >
                  {[
                    "running",
                    "waiting",
                    "queued",
                    "succeeded",
                    "failed",
                    "cancel_requested",
                    "recovery_required",
                  ].map((value) => (
                    <option key={value}>{value}</option>
                  ))}
                </select>
              </label>
              <button
                data-stream
                onClick={() => setText((value) => value + " More streamed text.")}
              >
                Stream
              </button>
              <button data-unmount onClick={() => setShow((value) => !value)}>
                Toggle work
              </button>
            </section>
            <section data-work-frame>
              {show ? (
                <TeamMemberActivity
                  member={member}
                  published={false}
                  snapshot={snapshot}
                  dispatch={async () => true}
                  client={{} as Client}
                  onSnapshot={() => {}}
                  onError={() => {}}
                  preserveReading={false}
                />
              ) : null}
            </section>
            <section data-history>
              <AssistantAvatar identity="assistant_writer" avatarId={avatarId} motion="static" />
              <span>Published answer</span>
            </section>
            <section className="avatar-motion-samples">
              {([24, 32, 48] as const).map((size) => (
                <AssistantAvatar
                  key={size}
                  identity="sample"
                  avatarId={avatarId}
                  size={size}
                  motion="static"
                />
              ))}
            </section>
            <div className="avatar-motion-scroll-space" aria-hidden="true" />
            <p>End of scroll sample</p>
          </main>
        </PortalContainerProvider>
      </div>
    </AppLanguageProvider>
  );
}
createRoot(document.getElementById("root")!).render(<Fixture />);
