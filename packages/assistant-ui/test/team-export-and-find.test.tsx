// @vitest-environment happy-dom
import { act, type ReactNode } from "react";
import { createRoot, type Root } from "react-dom/client";
import { I18nextProvider } from "react-i18next";
import { afterEach, beforeEach, describe, expect, it, vi } from "vite-plus/test";
import type {
  TeamMessageReadModel,
  TeamParticipantReadModel,
} from "@wanex/assistant/surface";
import { createAppI18n } from "../src/i18n/instance.js";
import type { Snapshot } from "../src/application/model.js";
import type { Client } from "../src/client/contracts.js";
import { formatTeamConversationMarkdown } from "../src/ui/conversation/export-markdown.js";
import { findTeamMatches } from "../src/ui/conversation/find-bar.js";
import { TeamTimeline } from "../src/ui/team/timeline.js";

const roots: Root[] = [];
beforeEach(() => vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true));
afterEach(async () => {
  await act(async () => {
    while (roots.length) roots.pop()!.unmount();
  });
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  document.body.replaceChildren();
});

const participants: readonly TeamParticipantReadModel[] = [
  {
    participantId: "part_user",
    kind: "user",
    role: "member",
    displayName: "You",
    state: "active",
    createdAt: 1_000,
    updatedAt: 1_000,
  },
  {
    participantId: "part_arch",
    kind: "agent",
    role: "coordinator",
    displayName: "Architect",
    state: "active",
    createdAt: 1_000,
    updatedAt: 1_000,
  },
  {
    participantId: "part_rev",
    kind: "agent",
    role: "member",
    displayName: "Reviewer",
    state: "active",
    createdAt: 1_000,
    updatedAt: 1_000,
  },
];

const messages: readonly TeamMessageReadModel[] = [
  {
    messageId: "tm_1",
    authorParticipantId: "part_user",
    kind: "message",
    status: "sent",
    content: [{ partId: "p_1", type: "text", text: "Let's evaluate SQLite WAL checkpoints." }],
    revision: 1,
    createdAt: Date.UTC(2026, 10, 26, 12, 0, 0),
    updatedAt: Date.UTC(2026, 10, 26, 12, 0, 0),
  },
  {
    messageId: "tm_2",
    authorParticipantId: "part_arch",
    authorSnapshot: {
      name: "Architect",
      assistantId: "asst_arch",
      revision: 1,
      sessionId: "ses_arch",
      turnId: "turn_arch",
      memoryCount: 0,
    },
    kind: "message",
    status: "sent",
    content: [
      { partId: "p_2", type: "text", text: "WAL mode avoids reader stalls under concurrent reads." },
      {
        partId: "p_3",
        type: "resource",
        resourceId: "res_diagram_1",
        sha256: "a".repeat(64),
        sizeBytes: 1024,
        kind: "image",
        mediaType: "image/png",
      },
    ],
    revision: 1,
    createdAt: Date.UTC(2026, 10, 26, 12, 1, 0),
    updatedAt: Date.UTC(2026, 10, 26, 12, 1, 0),
  },
  {
    messageId: "tm_cont",
    authorParticipantId: "part_user",
    continuesDeliveryId: "del_old",
    kind: "message",
    status: "sent",
    content: [{ partId: "p_cont", type: "text", text: "Internal continuation marker WAL" }],
    revision: 1,
    createdAt: Date.UTC(2026, 10, 26, 12, 1, 30),
    updatedAt: Date.UTC(2026, 10, 26, 12, 1, 30),
  },
  {
    messageId: "tm_3",
    authorParticipantId: "part_rev",
    authorSnapshot: {
      name: "Reviewer",
      assistantId: "asst_rev",
      revision: 1,
      sessionId: "ses_rev",
      turnId: "turn_rev",
      memoryCount: 0,
    },
    kind: "message",
    status: "sent",
    content: [{ partId: "p_4", type: "text", text: "Verify checkpoint size limits after heavy writes." }],
    revision: 1,
    createdAt: Date.UTC(2026, 10, 26, 12, 2, 0),
    updatedAt: Date.UTC(2026, 10, 26, 2, 0),
  },
];

async function mount(node: ReactNode): Promise<HTMLDivElement> {
  const container = document.createElement("div");
  document.body.append(container);
  const root = createRoot(container);
  roots.push(root);
  const i18n = createAppI18n("en");
  await act(async () => {
    root.render(<I18nextProvider i18n={i18n}>{node}</I18nextProvider>);
  });
  return container;
}

async function setInputValue(input: HTMLInputElement, value: string): Promise<void> {
  const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")?.set;
  await act(async () => {
    setter?.call(input, value);
    input.dispatchEvent(new Event("input", { bubbles: true }));
    input.dispatchEvent(new Event("change", { bubbles: true }));
  });
}

describe("Team conversation Markdown export & in-thread find", () => {
  it("formats Team conversation Markdown with title, mode, members, speakers, resources, and excludes continuations", () => {
    const markdown = formatTeamConversationMarkdown({
      title: "Storage Review",
      mode: "coordinated",
      participants,
      messages,
      labels: {
        untitled: "Group conversation",
        modeLabel: "Coordinated",
        user: "You",
        assistant: "Assistant",
        system: "System",
      },
    });

    expect(markdown).toContain("# Storage Review");
    expect(markdown).toContain("_Coordinated · Architect, Reviewer_");
    expect(markdown).toContain("## You · 2026-11-26 12:00 UTC");
    expect(markdown).toContain("Let's evaluate SQLite WAL checkpoints.");
    expect(markdown).toContain("## Architect · 2026-11-26 12:01 UTC");
    expect(markdown).toContain("> [image] image/png (res_diagram_1)");
    expect(markdown).toContain("## Reviewer · 2026-11-26 12:02 UTC");
    expect(markdown).not.toContain("Internal continuation marker");
  });

  it("matches message bodies and speaker names case-insensitively while skipping continuation rows", () => {
    const map = new Map(participants.map((member) => [member.participantId, member]));
    expect(findTeamMatches(messages, map, "wal")).toEqual(["tm_1", "tm_2"]);
    expect(findTeamMatches(messages, map, "reviewer")).toEqual(["tm_3"]);
    expect(findTeamMatches(messages, map, "   ")).toEqual([]);
  });

  it("opens ConversationFindBar in TeamTimeline, steps active matches, and closes on Escape", async () => {
    const onCloseFind = vi.fn();
    const snapshot = {
      conversation: { sessionId: undefined },
      view: { selection: { kind: "team", conversationId: "team_1" } },
      team: {
        state: "ready",
        conversationId: "team_1",
        conversations: [],
        work: [],
        page: {
          conversation: {
            conversationId: "team_1",
            title: "Storage Review",
            mode: "coordinated",
            state: "open",
            activeRound: false,
            updatedAt: Date.UTC(2026, 10, 26, 12, 2, 0),
          },
          participants,
          messages,
          rounds: [],
          deliveries: [],
        },
      },
    } as unknown as Snapshot;

    const client = {
      subscribe: () => () => {},
      readUsedMemory: vi.fn(),
    } as unknown as Client;

    const container = await mount(
      <TeamTimeline
        snapshot={snapshot}
        dispatch={async () => true}
        client={client}
        onSnapshot={() => {}}
        onError={() => {}}
        findOpen={true}
        findOpenNonce={1}
        onCloseFind={onCloseFind}
      />,
    );

    const input = container.querySelector<HTMLInputElement>("[data-ui-find-input]");
    expect(input).not.toBeNull();

    await setInputValue(input!, "WAL");
    expect(container.querySelector("[data-ui-find-count]")?.textContent).toBe("1 / 2");
    expect(container.querySelector('[data-ui-team-message-id="tm_1"]')?.getAttribute("data-ui-find-active")).toBe("true");
    expect(container.querySelector('[data-ui-team-message-id="tm_2"]')?.getAttribute("data-ui-find-match")).toBe("true");
    expect(container.querySelector('[data-ui-team-message-id="tm_2"]')?.getAttribute("data-ui-find-active")).toBeNull();

    await act(async () => {
      container.querySelector<HTMLButtonElement>("[data-ui-find-next]")?.click();
    });
    expect(container.querySelector("[data-ui-find-count]")?.textContent).toBe("2 / 2");
    expect(container.querySelector('[data-ui-team-message-id="tm_2"]')?.getAttribute("data-ui-find-active")).toBe("true");

    await act(async () => {
      input!.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
    });
    expect(onCloseFind).toHaveBeenCalledTimes(1);
  });
});
