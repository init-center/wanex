// @vitest-environment happy-dom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, describe, expect, it, vi } from "vite-plus/test";
import type { Action, Snapshot } from "../src/application/model.js";
import type { Client, QueuedTeamMessage } from "../src/client/contracts.js";
import { AppLanguageProvider } from "../src/i18n/provider.js";
import { Sidebar } from "../src/ui/navigation/sidebar.js";
import { TeamComposer } from "../src/ui/team/composer.js";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let root: Root | undefined;

afterEach(async () => {
  await act(async () => {
    root?.unmount();
  });
  root = undefined;
  document.body.innerHTML = "";
});

function setValue(element: HTMLInputElement | HTMLTextAreaElement, value: string): void {
  const proto =
    element instanceof HTMLTextAreaElement
      ? HTMLTextAreaElement.prototype
      : HTMLInputElement.prototype;
  Object.getOwnPropertyDescriptor(proto, "value")?.set?.call(element, value);
  element.dispatchEvent(new Event("input", { bubbles: true }));
  element.dispatchEvent(new Event("change", { bubbles: true }));
}

function teamSnapshot(options?: {
  readonly activeRound?: boolean;
  readonly attachments?: readonly {
    readonly kind: "assistant.attachment";
    readonly resourceId: string;
    readonly resourceKind: "document";
    readonly previewKind: "document";
    readonly state: "available";
    readonly sizeBytes: number;
    readonly sha256: string;
    readonly label: string;
    readonly mediaType: string;
    readonly addedAt: number;
  }[];
  readonly pinnedGroups?: readonly string[];
}): Snapshot {
  const activeRound = options?.activeRound ?? false;
  return {
    status: {
      ok: true,
      value: {
        state: {
          preferences: {
            theme: "light",
            density: "comfortable",
            pinnedSessions: [],
            pinnedGroups: options?.pinnedGroups ?? [],
          },
        },
      },
    },
    home: {
      ok: true,
      value: {
        modelEndpoints: {
          activeEndpointId: "ep_1",
          endpoints: [
            {
              id: "ep_1",
              active: true,
              credentialReady: true,
              providerId: "openai",
              model: { id: "gpt-test", inputModalities: ["text", "document", "image"] },
            },
          ],
        },
      },
    },
    view: {
      theme: "light",
      motion: "full",
      recentSessions: [],
      selection: { kind: "team", conversationId: "team_1" },
      conversationAttachmentCanUpload: true,
      conversationAttachments: options?.attachments ?? [],
      settings: {
        profile: {
          activeModelEndpointId: "ep_1",
          endpoints: [
            {
              id: "ep_1",
              enabled: true,
              credentialConfigured: true,
              protocol: { id: "openai-chat-completions" },
              model: { id: "gpt-test", operations: ["conversation"], inputModalities: ["text", "document", "image"], outputModalities: ["text"] },
            },
          ],
        },
      },
    },
    team: {
      state: "ready",
      conversationId: "team_1",
      availability: {
        kind: "assistant.team-availability",
        state: "ready",
        reason: "configured",
        capabilities: {
          canList: true,
          canCreateDiscussion: true,
          canCreateCoordinated: true,
          canManageParticipants: true,
          canAssignCoordinator: true,
          canSubmitRound: true,
        },
      },
      conversations: [
        {
          conversationId: "team_1",
          title: "Design Crew",
          mode: "discussion",
          state: "open",
          participantCount: 3,
          activeAgentCount: 2,
          activeRound,
          createdAt: 1000,
          updatedAt: 2000,
        },
        {
          conversationId: "team_2",
          title: "Ops Crew",
          mode: "coordinated",
          state: "open",
          participantCount: 3,
          activeAgentCount: 2,
          activeRound: false,
          createdAt: 1000,
          updatedAt: 1500,
        },
      ],
      work: [],
      page: {
        kind: "assistant.team-conversation-page",
        conversation: {
          conversationId: "team_1",
          title: "Design Crew",
          mode: "discussion",
          state: "open",
          participantCount: 3,
          activeAgentCount: 2,
          activeRound,
          createdAt: 1000,
          updatedAt: 2000,
        },
        participants: [
          {
            participantId: "user_1",
            kind: "user",
            state: "active",
            displayName: "You",
            createdAt: 1000,
            updatedAt: 1000,
          },
          {
            participantId: "agent_1",
            kind: "agent",
            state: "active",
            displayName: "Alpha",
            assistant: { id: "asst_alpha", revision: 1 },
            createdAt: 1000,
            updatedAt: 1000,
          },
          {
            participantId: "agent_2",
            kind: "agent",
            state: "active",
            displayName: "Beta",
            assistant: { id: "asst_beta", revision: 1 },
            createdAt: 1000,
            updatedAt: 1000,
          },
        ],
        messages: [],
        rounds: activeRound
          ? [
              {
                roundId: "round_1",
                sourceMessageId: "msg_1",
                status: "running",
                expected: 2,
                replied: 0,
                passed: 0,
                failed: 0,
                cancelled: 0,
                createdAt: 2000,
                updatedAt: 2000,
              },
            ]
          : [],
        deliveries: [],
        assistants: [
          { id: "asst_alpha", name: "Alpha", revision: 1, archived: false },
          { id: "asst_beta", name: "Beta", revision: 1, archived: false },
        ],
        work: [],
        observedAt: 2000,
      },
    },
  } as unknown as Snapshot;
}

describe("Sidebar GroupRow menu (rename, pin, close)", () => {
  it("sorts pinned groups first and dispatches rename, pin, and close from the sidebar group menu", async () => {
    const dispatched: Action[] = [];
    const dispatch = vi.fn(async (action: Action) => {
      dispatched.push(action);
      return true;
    });
    const host = document.createElement("div");
    document.body.append(host);
    root = createRoot(host);

    await act(async () => {
      root!.render(
        <AppLanguageProvider locale="en">
          <Sidebar
            snapshot={teamSnapshot({ pinnedGroups: ["team_2"] })}
            dispatch={dispatch}
            dispatchResult={async (action) => {
              await dispatch(action);
              return {
                ok: true as const,
                action: action.type,
                snapshot: teamSnapshot(),
              };
            }}
            pendingActionTypes={new Set()}
            drawerOpen={false}
            collapsed={false}
            navigationRef={{ current: null }}
            onKeyDown={() => {}}
            onNavigate={() => {}}
            onCloseNavigation={() => {}}
            onGroupCreated={() => {}}
            openSettings={() => {}}
            openSearch={() => {}}
            startNew={() => {}}
            toggleTheme={() => {}}
          />
        </AppLanguageProvider>,
      );
    });

    // Pinned group "team_2" sorts above "team_1"
    const items = [...document.querySelectorAll<HTMLLIElement>("[data-ui-team-item]")];
    expect(items.map((el) => el.dataset.uiTeamItem)).toEqual(["team_2", "team_1"]);
    expect(items[0]!.dataset.uiTeamPinned).toBe("true");

    // Open menu on team_1 and click Pin
    await act(async () => {
      document.querySelector<HTMLButtonElement>('[data-ui-team-menu-trigger="team_1"]')!.click();
    });
    const menuItems = () => [...document.querySelectorAll<HTMLElement>('[role="menuitem"]')];
    expect(menuItems().map((el) => el.textContent?.trim())).toEqual([
      "Rename",
      "Pin",
      "Close group",
    ]);

    await act(async () => {
      menuItems()[1]!.click();
    });
    expect(dispatched).toContainEqual({
      type: "update-preferences",
      input: { preferences: { pinnedGroups: ["team_2", "team_1"] } },
    });

    // Open menu on team_1 and click Rename
    await act(async () => {
      document.querySelector<HTMLButtonElement>('[data-ui-team-menu-trigger="team_1"]')!.click();
    });
    await act(async () => {
      menuItems()[0]!.click();
    });
    const renameInput = document.querySelector<HTMLInputElement>('[data-ui-team-rename="team_1"] input')!;
    expect(renameInput).not.toBeNull();
    await act(async () => {
      setValue(renameInput, "Renamed Crew");
      document
        .querySelector<HTMLFormElement>('[data-ui-team-rename="team_1"]')!
        .dispatchEvent(new Event("submit", { bubbles: true, cancelable: true }));
    });
    expect(dispatched).toContainEqual({
      type: "rename-team-conversation",
      input: { conversationId: "team_1", title: "Renamed Crew" },
    });

    // Open menu on team_2 and click Close group -> confirm dialog -> close-team-conversation
    await act(async () => {
      document.querySelector<HTMLButtonElement>('[data-ui-team-menu-trigger="team_2"]')!.click();
    });
    await act(async () => {
      menuItems()[2]!.click();
    });
    const confirmButton = [
      ...document.querySelectorAll<HTMLButtonElement>('[role="alertdialog"] button'),
    ].find((btn) => btn.textContent?.trim() === "Close group");
    expect(confirmButton).toBeDefined();
    await act(async () => {
      confirmButton!.click();
    });
    expect(dispatched).toContainEqual({
      type: "close-team-conversation",
      input: { conversationId: "team_2" },
    });
  });
});

describe("TeamComposer attachments, running queue, and discussion style toggle", () => {
  it("switches discussionStyle, queues follow-ups during an active round, supports edit/remove, and auto-dispatches on settle", async () => {
    const dispatched: Action[] = [];
    const dispatch = vi.fn(async (action: Action) => {
      dispatched.push(action);
      return { ok: true as const, action: action.type, snapshot: teamSnapshot() };
    });
    const drafts = new Map<
      string,
      {
        readonly text: string;
        readonly discussionStyle?: "auto" | "sequential" | "independent";
        readonly queued?: readonly QueuedTeamMessage[];
      }
    >();
    const host = document.createElement("div");
    document.body.append(host);
    root = createRoot(host);

    const renderComposer = async (snap: Snapshot) => {
      await act(async () => {
        root!.render(
          <AppLanguageProvider locale="en">
            <TeamComposer
              snapshot={snap}
              dispatch={dispatch}
              drafts={drafts}
              client={{} as Client}
              uploadFiles={vi.fn()}
              onOpenModels={() => {}}
            />
          </AppLanguageProvider>,
        );
      });
    };

    // 1. Active round -> queue mode + switch discussion style to Parallel ("independent")
    await renderComposer(teamSnapshot({ activeRound: true }));
    expect(
      document.querySelector<HTMLElement>("[data-ui-team-composer]")?.dataset.uiTeamComposerMode,
    ).toBe("queue");
    expect(document.querySelector("[data-ui-team-attach]")).not.toBeNull();

    await act(async () => {
      document
        .querySelector<HTMLButtonElement>('[data-ui-discussion-style-option="independent"]')!
        .click();
    });
    expect(
      document.querySelector<HTMLElement>("[data-ui-team-discussion-style]")?.dataset
        .uiTeamDiscussionStyle,
    ).toBe("independent");

    // Queue first message
    const textarea = () => document.querySelector<HTMLTextAreaElement>('textarea[name="team-message"]')!;
    await act(async () => {
      setValue(textarea(), "Follow-up one");
    });
    await act(async () => {
      document
        .querySelector<HTMLFormElement>("[data-ui-team-composer]")!
        .dispatchEvent(new Event("submit", { bubbles: true, cancelable: true }));
    });
    // Queue second message then remove it
    await act(async () => {
      setValue(textarea(), "Follow-up two");
    });
    await act(async () => {
      document
        .querySelector<HTMLFormElement>("[data-ui-team-composer]")!
        .dispatchEvent(new Event("submit", { bubbles: true, cancelable: true }));
    });

    const queuedNodes = () => [...document.querySelectorAll<HTMLLIElement>("[data-ui-team-queued-item]")];
    expect(queuedNodes()).toHaveLength(2);
    expect(dispatched).toHaveLength(0);

    // Remove the second queued item
    await act(async () => {
      queuedNodes()[1]!.querySelector<HTMLButtonElement>("[data-ui-team-queue-remove]")!.click();
    });
    expect(queuedNodes()).toHaveLength(1);

    // 2. Round settles -> head queued item auto-dispatches with discussionStyle: "independent"
    await renderComposer(teamSnapshot({ activeRound: false }));
    expect(dispatched).toHaveLength(1);
    expect(dispatched[0]).toMatchObject({
      type: "submit-team-round",
      input: {
        conversationId: "team_1",
        text: "Follow-up one",
        discussionStyle: "independent",
      },
    });
  });

  it("submits staged group attachments even when text is empty", async () => {
    const dispatched: Action[] = [];
    const dispatch = vi.fn(async (action: Action) => {
      dispatched.push(action);
      return { ok: true as const, action: action.type, snapshot: teamSnapshot() };
    });
    const drafts = new Map<string, { readonly text: string }>();
    const host = document.createElement("div");
    document.body.append(host);
    root = createRoot(host);

    await act(async () => {
      root!.render(
        <AppLanguageProvider locale="en">
          <TeamComposer
            snapshot={teamSnapshot({
              attachments: [
                {
                  kind: "assistant.attachment",
                  resourceId: "res_team_doc_1",
                  resourceKind: "document",
                  previewKind: "document",
                  state: "available",
                  sizeBytes: 128,
                  sha256: "a".repeat(64),
                  label: "brief.txt",
                  mediaType: "text/plain",
                  addedAt: 2000,
                },
              ],
            })}
            dispatch={dispatch}
            drafts={drafts}
            client={{} as Client}
            uploadFiles={vi.fn()}
            onOpenModels={() => {}}
          />
        </AppLanguageProvider>,
      );
    });

    const sendButton = document.querySelector<HTMLButtonElement>('button[type="submit"]')!;
    expect(sendButton.disabled).toBe(false);
    await act(async () => {
      document
        .querySelector<HTMLFormElement>("[data-ui-team-composer]")!
        .dispatchEvent(new Event("submit", { bubbles: true, cancelable: true }));
    });
    expect(dispatched).toHaveLength(1);
    expect(dispatched[0]).toMatchObject({
      type: "submit-team-round",
      input: {
        conversationId: "team_1",
        text: "",
        attachmentResourceIds: ["res_team_doc_1"],
      },
    });
  });
});
