import { useRef, useState } from "react";
import { createRoot } from "react-dom/client";
import type {
  Snapshot,
  ActionResult,
} from "../../../../packages/assistant-ui/src/application/model.js";
import type { AssistantProfile } from "../../../assistant/src/assistants.js";
import { AppLanguageProvider } from "../../../../packages/assistant-ui/src/i18n/provider.js";
import { TeamCreateDialog } from "../../../../packages/assistant-ui/src/ui/team/create.js";
import { AssistantAvatarPicker } from "../../../../packages/assistant-ui/src/ui/assistant-avatar/picker.js";
import { TeamContext } from "../../../../packages/assistant-ui/src/ui/team/context.js";
import { PermissionSelector } from "../../../../packages/assistant-ui/src/ui/composer/permissions.js";
import { TeamComposer } from "../../../../packages/assistant-ui/src/ui/team/composer.js";
import { PortalContainerProvider } from "../../../../packages/assistant-ui/src/ui/primitives/portal.js";
import shell from "../../../../packages/assistant-ui/src/ui/shell/styles.module.css";
import "../../../../packages/assistant-ui/src/assets/styles.css";
import "./fixture.css";

const profiles: AssistantProfile[] = [
  "Researcher",
  "Writer",
  "Reviewer",
  "Planner",
  "Engineer",
  "Designer",
  "Editor",
  "Analyst",
].map((name, i) => ({
  id: `asst_${i}`,
  name,
  description: "Review sources and preserve the evidence.",
  identity: "Find reliable evidence.",
  workingRules: "Keep original rules.",
  access: "workspace",
  revision: 1,
  archived: false,
  updatedAt: 1,
  avatarId: (
    ["pearl", "mona", "ada", "leonardo", "newton", "vangogh", "beethoven", "rembrandt"] as const
  )[i]!,
}));
const snapshot = {
  conversation: {},
  view: {
    settings: { profile: { endpoints: [] } },
    workspaceFolders: {
      available: true,
      canPick: false,
      folders: [],
      recent: [],
      permissions: {
        hostId: "local",
        revision: 1,
        preset: "workspace_edit",
        allowedPresets: ["read_only", "workspace_edit", "full_access"],
        execution: { commands: { available: true } },
      },
    },
  },
  team: {
    kind: "web.team",
    state: "ready",
    conversationId: "group_fixture",
    availability: { capabilities: { canCreateDiscussion: true, canCreateCoordinated: true } },
    page: {
      conversation: {
        conversationId: "group_fixture",
        title: "Architecture review",
        state: "open",
        mode: "coordinated",
        coordinatorParticipantId: "member_0",
        activeAgentCount: 2,
        activeRound: false,
      },
      messages: [],
      assistants: profiles,
      participants: profiles.slice(0, 2).map((profile, i) => ({
        participantId: `member_${i}`,
        kind: "agent",
        state: "active",
        displayName: profile.name,
        avatarId: profile.avatarId,
        assistant: { id: profile.id, revision: 1 },
      })),
      rounds: [],
    },
  },
} as unknown as Snapshot;
function Fixture() {
  const [container, setContainer] = useState<HTMLDivElement | null>(null),
    [open, setOpen] = useState(true),
    [setup, setSetup] = useState(false);
  const drafts = useRef(new Map());
  const query = new URLSearchParams(location.search),
    locale = query.get("locale") === "zh-CN" ? "zh-CN" : "en";
  const scenario = query.get("scenario");
  const detailsSnapshot = {
    ...snapshot,
    team: {
      ...snapshot.team,
      page: {
        ...snapshot.team.page!,
        conversation: {
          ...snapshot.team.page!.conversation,
          title: locale === "zh-CN" ? "产品与体验设计" : "Product & experience design",
        },
        assistants: query.get("empty") ? profiles.slice(0, 2) : profiles,
        participants: query.get("full")
          ? profiles.map((profile, i) => ({
              participantId: `member_${i}`,
              kind: "agent",
              state: "active",
              displayName: profile.name,
              avatarId: profile.avatarId,
              assistant: { id: profile.id, revision: 1 },
            }))
          : snapshot.team.page!.participants,
      },
    },
  } as Snapshot;
  const result = async (
    action: Parameters<
      import("../../../../packages/assistant-ui/src/ui/shared/action.js").DispatchActionResult
    >[0],
  ) =>
    ({
      ok: true,
      action: action.type,
      snapshot,
      ...(action.type === "read-group-folders"
        ? {
            output: {
              kind: "web.group-folders",
              result: {
                kind: "assistant.group-folders",
                canPick: false,
                projects: [],
                link: { revision: null, project: null },
              },
            },
          }
        : {}),
    }) as ActionResult;
  return (
    <AppLanguageProvider locale={locale}>
      <div
        ref={setContainer}
        className={shell.shell}
        data-ui-assistant-shell
        data-theme={query.get("theme") ?? "light"}
      >
        <PortalContainerProvider value={container}>
          {scenario === "details" ? (
            <TeamContext
              snapshot={detailsSnapshot}
              dispatch={async () => false}
              dispatchResult={result}
              pendingActionTypes={new Set()}
              onClose={() => {}}
              onOpenAssistants={() => setSetup(true)}
            />
          ) : scenario === "avatar" ? (
            <main className="group-polish-fixture">
              <AssistantAvatarPicker
                identity="fixture"
                avatarId="vangogh"
                disabled={false}
                onChange={() => {}}
              />
            </main>
          ) : scenario === "permissions" ? (
            <main className="group-polish-fixture">
              <PermissionSelector snapshot={snapshot} busy={false} dispatch={async () => false} />
            </main>
          ) : (
            <>
              <main className="group-polish-fixture">
                <h1>{locale === "en" ? "Group conversation" : "群组会话"}</h1>
                <button data-open onClick={() => setOpen(true)}>
                  {locale === "en" ? "New group" : "新建群组"}
                </button>
                {setup ? <output data-setup>Model setup</output> : null}
                <TeamComposer
                  snapshot={snapshot}
                  drafts={drafts.current}
                  dispatch={async () => false}
                  onOpenModels={() => setSetup(true)}
                />
              </main>
              {open ? (
                <TeamCreateDialog
                  snapshot={snapshot}
                  dispatch={async (action) =>
                    ({
                      ok: true,
                      action: action.type,
                      snapshot,
                      ...(action.type === "list-assistants"
                        ? {
                            output: {
                              kind: "web.assistant-library",
                              result: {
                                kind: "assistant.library",
                                available: true,
                                assistants: profiles,
                              },
                            },
                          }
                        : {}),
                    }) as ActionResult
                  }
                  onClose={() => setOpen(false)}
                  onCreated={() => setOpen(false)}
                />
              ) : null}
            </>
          )}
          {setup && scenario === "details" ? (
            <output data-managed-assistants>Assistant settings opened</output>
          ) : null}
        </PortalContainerProvider>
      </div>
    </AppLanguageProvider>
  );
}
createRoot(document.querySelector("#root")!).render(<Fixture />);
