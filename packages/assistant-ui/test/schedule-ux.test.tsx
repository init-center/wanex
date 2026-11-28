// @vitest-environment happy-dom
import { act, type ReactNode } from "react";
import { createRoot, type Root } from "react-dom/client";
import { I18nextProvider } from "react-i18next";
import { afterEach, beforeEach, describe, expect, it, vi } from "vite-plus/test";
import type { ScheduleDefinition, ScheduleDefinitionSummary } from "@wanex/assistant";
import { createAppI18n } from "../src/i18n/instance.js";
import { SchedulesSection } from "../src/ui/settings/schedules.js";
import type { Action, ActionResult, ScheduleSettingsViewModel, Snapshot } from "../src/application/model.js";
import type {
  ChannelAccountView,
  ChannelSettingsClient,
  ScheduleChannelPushBinding,
} from "../src/client/contracts.js";
import type { DispatchActionResult } from "../src/ui/shared/action.js";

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

async function click(element: Element | null): Promise<void> {
  if (!(element instanceof HTMLElement)) throw new Error("expected clickable HTMLElement");
  await act(async () => {
    element.click();
  });
}

async function setInputValue(input: Element | null, value: string): Promise<void> {
  if (!(input instanceof HTMLInputElement) && !(input instanceof HTMLTextAreaElement)) {
    throw new Error("expected HTMLInputElement or HTMLTextAreaElement");
  }
  const proto = input instanceof HTMLTextAreaElement ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
  const setter = Object.getOwnPropertyDescriptor(proto, "value")?.set;
  await act(async () => {
    setter?.call(input, value);
    input.dispatchEvent(new Event("input", { bubbles: true }));
    input.dispatchEvent(new Event("change", { bubbles: true }));
  });
}

function createSnapshot(schedules: readonly ScheduleDefinitionSummary[], nextCursor?: string): Snapshot {
  const scheduleSettings: ScheduleSettingsViewModel = {
    state: "ready",
    schedules,
    ...(nextCursor === undefined ? {} : { nextCursor }),
    availability: {
      kind: "assistant.schedule-availability",
      state: "ready",
      reason: "configured",
      capabilities: {
        canList: true,
        canCreate: true,
        canEdit: true,
        canSetEnabled: true,
        canRemove: true,
        canRunNow: true,
        canSkipNext: true,
        canListRuns: true,
      },
    },
  };
  return {
    conversation: { sessionId: "ses_current" },
    view: {
      recentSessions: [
        { sessionId: "ses_current", label: "Current Planning Thread", updatedAt: 200, revision: 1, selected: true, archived: false },
        { sessionId: "ses_weekly", label: "Weekly Report Thread", updatedAt: 100, revision: 1, selected: false, archived: false },
      ],
      settings: {
        profile: {
          activeModelEndpointId: "ep_main",
          endpoints: [
            {
              id: "ep_main",
              model: { id: "claude-sonnet", operations: ["conversation"] },
            },
          ],
        },
        schedules: scheduleSettings,
      },
    },
  } as unknown as Snapshot;
}

function makeSummary(overrides: Partial<ScheduleDefinitionSummary> = {}): ScheduleDefinitionSummary {
  const scheduleId = overrides.scheduleId ?? "schedule_00000000000000000000000000000001";
  const revision = overrides.revision ?? 2;
  return {
    kind: "assistant.schedule-summary",
    scheduleId,
    title: "Daily digest",
    enabled: true,
    trigger: { kind: "cron", expression: "0 9 * * *", timeZone: "Asia/Shanghai" },
    revision,
    updatedAt: 1_000,
    status: {
      kind: "assistant.schedule-status",
      scheduleId,
      definitionRevision: revision,
      state: "scheduled",
      nextAt: Date.now() + 3_600_000,
      lastOutcome: {
        kind: "submitted",
        occurrenceAt: Date.now() - 3_600_000,
        settledAt: Date.now() - 3_599_000,
        sessionId: "ses_schedule_00000000000000000000000000000001",
        turnId: "turn_schedule_1",
        executionState: "succeeded",
        finishedAt: Date.now() - 3_500_000,
      },
    },
    ...overrides,
  };
}

function makeDefinition(summary: ScheduleDefinitionSummary, overrides: Partial<ScheduleDefinition> = {}): ScheduleDefinition {
  return {
    kind: "assistant.schedule-definition",
    scheduleId: summary.scheduleId,
    ...(summary.title === undefined ? {} : { title: summary.title }),
    prompt: "Summarize yesterday's work.",
    enabled: summary.enabled,
    trigger: summary.trigger,
    ...(summary.endsAt === undefined ? {} : { endsAt: summary.endsAt }),
    sessionPolicy: { kind: "isolated" },
    modelPolicy: { kind: "active" },
    overlapPolicy: "skip_if_running",
    misfirePolicy: "skip",
    revision: summary.revision,
    createdAt: 500,
    updatedAt: summary.updatedAt,
    ...overrides,
  };
}

describe("SchedulesSection upgraded UX", () => {
  it("supports search, status filters, load-more pagination, run-now, run history, and session navigation", async () => {
    const first = makeSummary({
      scheduleId: "schedule_00000000000000000000000000000001",
      title: "Morning email digest",
      enabled: true,
    });
    const second = makeSummary({
      scheduleId: "schedule_00000000000000000000000000000002",
      title: "Failed backup check",
      enabled: false,
      status: {
        kind: "assistant.schedule-status",
        scheduleId: "schedule_00000000000000000000000000000002",
        definitionRevision: 2,
        state: "disabled",
        lastOutcome: {
          kind: "submitted",
          occurrenceAt: Date.now() - 7_200_000,
          settledAt: Date.now() - 7_199_000,
          sessionId: "ses_schedule_failed",
          turnId: "turn_schedule_failed",
          executionState: "failed",
          errorMessage: "Provider timeout",
        },
      },
    });
    const third = makeSummary({
      scheduleId: "schedule_00000000000000000000000000000003",
      title: "Loaded page item",
      enabled: true,
    });
    const snapshot = createSnapshot([first, second], "cursor_page_2");
    const openSession = vi.fn();
    const dispatched: Action[] = [];
    const dispatch: DispatchActionResult = async (action) => {
      dispatched.push(action);
      if (action.type === "load-more-schedules") {
        return {
          ok: true,
          action: action.type,
          snapshot,
          output: {
            kind: "web.schedule-action",
            action: "load-more-schedules",
            result: {
              kind: "assistant.schedule-list",
              availability: snapshot.view.settings.schedules.availability!,
              schedules: [third],
            },
          },
        } as ActionResult;
      }
      if (action.type === "run-schedule-now") {
        return {
          ok: true,
          action: action.type,
          snapshot,
          output: {
            kind: "web.schedule-action",
            action: "run-schedule-now",
            result: {
              kind: "assistant.schedule.triggered",
              scheduleId: action.input.scheduleId,
              occurrenceAt: Date.now(),
              sessionId: "ses_schedule_manual_run",
              turnId: "turn_schedule_manual_run",
              jobId: "job_schedule_manual_run",
            },
          },
        } as ActionResult;
      }
      if (action.type === "list-schedule-runs") {
        return {
          ok: true,
          action: action.type,
          snapshot,
          output: {
            kind: "web.schedule-action",
            action: "list-schedule-runs",
            result: {
              kind: "assistant.schedule.runs",
              scheduleId: action.input.scheduleId,
              runs: [
                {
                  occurrenceAt: Date.now() - 60_000,
                  definitionRevision: 2,
                  triggerKind: "manual",
                  state: "submitted",
                  settledAt: Date.now() - 59_000,
                  sessionId: "ses_schedule_history_1",
                  turnId: "turn_schedule_history_1",
                  executionState: "failed",
                  errorMessage: "Rate limited",
                },
              ],
            },
          },
        } as ActionResult;
      }
      return { ok: true, action: action.type, snapshot } as ActionResult;
    };

    const container = await mount(
      <SchedulesSection
        scheduleSettings={snapshot.view.settings.schedules}
        snapshot={snapshot}
        dispatch={dispatch}
        onOpenSession={openSession}
      />,
    );

    expect(container.querySelectorAll("[data-ui-schedule]")).toHaveLength(2);
    expect(container.textContent).toContain("Provider timeout");

    // Filter to attention items
    await click(container.querySelector('[data-ui-schedule-filter="attention"]'));
    expect(container.querySelectorAll("[data-ui-schedule]")).toHaveLength(1);
    expect(container.textContent).toContain("Failed backup check");

    // Back to all & load more
    await click(container.querySelector('[data-ui-schedule-filter="all"]'));
    await click(container.querySelector("[data-ui-schedule-load-more]"));
    expect(container.querySelectorAll("[data-ui-schedule]")).toHaveLength(3);
    expect(container.textContent).toContain("Loaded page item");

    // Search filters by title
    await setInputValue(container.querySelector("[data-ui-schedule-search]"), "morning");
    expect(container.querySelectorAll("[data-ui-schedule]")).toHaveLength(1);

    // Run now + jump to triggered session
    await click(container.querySelector(`[data-ui-schedule-menu="${first.scheduleId}"]`));
    await click(document.querySelector(`[data-ui-schedule-run-now="${first.scheduleId}"]`));
    await click(container.querySelector("[data-ui-schedule-open-triggered]"));
    expect(openSession).toHaveBeenCalledWith("ses_schedule_manual_run");

    // Open run history and jump from history row
    await click(container.querySelector(`[data-ui-schedule-menu="${first.scheduleId}"]`));
    await click(document.querySelector(`[data-ui-schedule-history="${first.scheduleId}"]`));
    const historyDialog = document.querySelector("[data-ui-schedule-history-dialog]");
    expect(historyDialog).toBeTruthy();
    expect(historyDialog!.textContent).toContain("Rate limited");
    await click(document.querySelector("[data-ui-schedule-history-list] button"));
    expect(openSession).toHaveBeenCalledWith("ses_schedule_history_1");
  });

  it("previews disabled schedules, searches timezones, supports month-end hint and named conversation picker", async () => {
    const disabled = makeSummary({
      scheduleId: "schedule_00000000000000000000000000000009",
      title: "Paused monthly close",
      enabled: false,
      trigger: { kind: "cron", expression: "0 18 31 * *", timeZone: "Asia/Shanghai" },
      status: {
        kind: "assistant.schedule-status",
        scheduleId: "schedule_00000000000000000000000000000009",
        definitionRevision: 2,
        state: "disabled",
      },
    });
    const snapshot = createSnapshot([disabled]);
    const dispatch: DispatchActionResult = async (action) => {
      if (action.type === "read-schedule") {
        return {
          ok: true,
          action: action.type,
          snapshot,
          output: {
            kind: "web.schedule-action",
            action: "read-schedule",
            result: {
              kind: "assistant.schedule.found",
              definition: makeDefinition(disabled, {
                sessionPolicy: { kind: "reuse", sessionId: "ses_weekly" },
              }),
              status: disabled.status,
            },
          },
        } as ActionResult;
      }
      return { ok: true, action: action.type, snapshot } as ActionResult;
    };

    const container = await mount(
      <SchedulesSection
        scheduleSettings={snapshot.view.settings.schedules}
        snapshot={snapshot}
        dispatch={dispatch}
      />,
    );

    await click(container.querySelector(`[data-ui-schedule-menu="${disabled.scheduleId}"]`));
    expect(document.querySelector(`[data-ui-schedule-edit="${disabled.scheduleId}"]`)!.textContent).toBe("Edit");
    expect(document.querySelector(`[data-ui-schedule-remove="${disabled.scheduleId}"]`)!.textContent).toBe("Remove");
    await click(document.querySelector(`[data-ui-schedule-edit="${disabled.scheduleId}"]`));

    // Clock popover opens as floating panel with quick presets
    await click(document.querySelector('button[aria-label="Choose time"]'));
    expect(document.querySelector('[data-ui-select="scheduleHour"]')).toBeTruthy();
    expect(document.querySelector('[data-ui-select="scheduleMinute"]')).toBeTruthy();
    await click([...document.querySelectorAll("button")].find((btn) => btn.textContent === "09:00") ?? null);
    expect(document.querySelector<HTMLInputElement>('input[name="scheduleTime"]')!.value).toBe("09:00");

    // Disabled schedule still previews next run time AND shows short-month hint for day 31
    const preview = document.querySelector("[data-ui-schedule-preview]")!;
    expect(preview.textContent).toContain("Disabled · if enabled");
    expect(preview.textContent).toContain("09:00");
    expect(document.body.textContent).toContain("Months with fewer days will skip day 31");

    // Searchable timezone picker filters and selects Pacific/Auckland
    await click(document.querySelector('[data-ui-select="timeZone"]'));
    await setInputValue(document.querySelector('[data-ui-select-popup] input[type="search"]'), "Auckland");
    await click(document.querySelector('[data-ui-select-option="Pacific/Auckland"]'));
    expect(document.querySelector('[data-ui-select="timeZone"]')!.textContent).toContain("Pacific/Auckland");

    // Open run options: named conversation selector shows "Weekly Report Thread"
    await click(document.querySelector("[data-ui-disclosure-trigger]"));
    expect(document.querySelector('[data-ui-select="reuseSessionId"]')!.textContent).toContain("Weekly Report Thread");
  });

  it("loads assistants for schedule binding, saves assistantId, and displays bound assistant on schedule rows", async () => {
    const bound = makeSummary({
      scheduleId: "schedule_00000000000000000000000000000010",
      title: "Ops Briefing",
      assistantId: "asst_ops",
      enabled: true,
    });
    const snapshot = createSnapshot([bound]);
    const dispatched: Action[] = [];
    const dispatch: DispatchActionResult = async (action) => {
      dispatched.push(action);
      if (action.type === "list-assistants") {
        return {
          ok: true,
          action: action.type,
          snapshot,
          output: {
            kind: "web.assistant-library",
            result: {
              kind: "assistant.library",
              available: true,
              assistants: [
                {
                  id: "asst_ops",
                  revision: 1,
                  archived: false,
                  updatedAt: 1_000,
                  avatarId: "pearl",
                  name: "Ops Reviewer",
                  description: "Daily ops",
                  identity: "Ops",
                  workingRules: "Concise",
                  access: "workspace",
                },
              ],
            },
          },
        } as ActionResult;
      }
      if (action.type === "create-schedule") {
        return {
          ok: true,
          action: action.type,
          snapshot,
          output: {
            kind: "web.schedule-action",
            action: "create-schedule",
            result: {
              kind: "assistant.schedule.applied",
              operation: "create",
              definition: makeDefinition(bound, {
                ...(action.input.definition.assistantId === undefined ? {} : { assistantId: action.input.definition.assistantId }),
              }),
            },
          },
        } as ActionResult;
      }
      return { ok: true, action: action.type, snapshot } as ActionResult;
    };

    const container = await mount(
      <SchedulesSection
        scheduleSettings={snapshot.view.settings.schedules}
        snapshot={snapshot}
        dispatch={dispatch}
      />,
    );

    // Wait a tick for lazy list-assistants to resolve and label the bound schedule row
    await act(async () => { await Promise.resolve(); });
    expect(container.querySelector(`[data-ui-schedule="${bound.scheduleId}"]`)?.textContent).toContain("Ops Reviewer");

    // Open New Schedule form -> Run Options -> pick Ops Reviewer -> submit
    await click(container.querySelector("[data-ui-schedule-create]"));
    await setInputValue(document.querySelector('input[name="title"]'), "Nightly Ops");
    await setInputValue(document.querySelector('textarea[name="prompt"]'), "Review logs");
    await click(document.querySelector("[data-ui-disclosure-trigger]"));
    await click(document.querySelector('[data-ui-select="assistantId"]'));
    await click(document.querySelector('[data-ui-select-option="asst_ops"]'));
    await click(document.querySelector('[data-ui-schedule-form] button[type="submit"]'));

    expect(dispatched).toContainEqual(
      expect.objectContaining({
        type: "create-schedule",
        input: expect.objectContaining({
          definition: expect.objectContaining({
            title: "Nightly Ops",
            prompt: "Review logs",
            assistantId: "asst_ops",
          }),
        }),
      }),
    );
  });

  it("progressively exposes IM channel push delivery on schedules, binds on create, displays badge, and clears on remove", async () => {
    const existing = makeSummary({
      scheduleId: "schedule_00000000000000000000000000000021",
      title: "Morning Brief",
    });
    const createdSummary = makeSummary({
      scheduleId: "schedule_00000000000000000000000000000022",
      title: "Evening News",
    });
    const snapshot = createSnapshot([existing]);

    // 1. Without channelSettings, the push selector is completely hidden.
    const emptyDispatch: DispatchActionResult = async (action) =>
      ({ ok: true, action: action.type, snapshot }) as ActionResult;
    const plain = await mount(
      <SchedulesSection
        scheduleSettings={snapshot.view.settings.schedules}
        snapshot={snapshot}
        dispatch={emptyDispatch}
      />,
    );
    await click(plain.querySelector("[data-ui-schedule-create]"));
    expect(document.querySelector("[data-ui-schedule-push-field]")).toBeNull();
    await act(async () => {
      while (roots.length) roots.pop()!.unmount();
    });
    document.body.replaceChildren();

    // 2. With connected channels (Feishu push-capable + QQ passive-only), show Feishu and omit QQ.
    const channels: readonly ChannelAccountView[] = [
      {
        channelId: "ch-feishu-1",
        platform: "feishu",
        label: "飞书",
        enabled: true,
        state: "online",
        ownerBound: true,
        ownerLabel: "ou_1",
        dmPolicy: "owner_only",
        allowedPeerIds: [],
        allowGroups: false,
        supportsProactivePush: true,
        createdAt: 1,
        updatedAt: 2,
      },
      {
        channelId: "ch-qq-1",
        platform: "qq",
        label: "QQ",
        enabled: true,
        state: "online",
        ownerBound: true,
        dmPolicy: "owner_only",
        allowedPeerIds: [],
        allowGroups: false,
        supportsProactivePush: false,
        createdAt: 1,
        updatedAt: 2,
      },
    ];
    let bindings: ScheduleChannelPushBinding[] = [
      {
        scheduleId: existing.scheduleId,
        channelId: "ch-feishu-1",
        updatedAt: 10,
      },
    ];
    const setSchedulePush = vi.fn(async (req: { readonly scheduleId: string; readonly channelId: string | null }) => {
      if (req.channelId === null) {
        bindings = bindings.filter((b) => b.scheduleId !== req.scheduleId);
        return null;
      }
      const next: ScheduleChannelPushBinding = {
        scheduleId: req.scheduleId,
        channelId: req.channelId,
        updatedAt: 20,
      };
      bindings = [...bindings.filter((b) => b.scheduleId !== req.scheduleId), next];
      return next;
    });
    const channelSettings: ChannelSettingsClient = {
      listChannels: vi.fn(async () => channels),
      listSchedulePushes: vi.fn(async () => bindings),
      setSchedulePush,
      startQrOnboarding: vi.fn(),
      pollQrOnboarding: vi.fn(),
      cancelQrOnboarding: vi.fn(),
      connectTelegram: vi.fn(),
      connectChannel: vi.fn(),
      refreshOwnerPairing: vi.fn(),
      updateChannel: vi.fn(),
      sendTestMessage: vi.fn(),
      disconnectChannel: vi.fn(),
    };

    const dispatch: DispatchActionResult = async (action) => {
      if (action.type === "create-schedule") {
        return {
          ok: true,
          action: action.type,
          snapshot,
          output: {
            kind: "web.schedule-action",
            action: "create-schedule",
            result: {
              kind: "assistant.schedule.applied",
              operation: "create",
              definition: makeDefinition(createdSummary),
            },
          },
        } as ActionResult;
      }
      if (action.type === "remove-schedule") {
        return {
          ok: true,
          action: action.type,
          snapshot,
          output: {
            kind: "web.schedule-action",
            action: "remove-schedule",
            result: {
              kind: "assistant.schedule.applied",
              operation: "remove",
              scheduleId: action.input.scheduleId,
              revision: 3,
            },
          },
        } as ActionResult;
      }
      return { ok: true, action: action.type, snapshot } as ActionResult;
    };

    const container = await mount(
      <SchedulesSection
        scheduleSettings={snapshot.view.settings.schedules}
        snapshot={snapshot}
        dispatch={dispatch}
        channelSettings={channelSettings}
      />,
    );
    await act(async () => {
      await Promise.resolve();
      await Promise.resolve();
    });

    // Existing bound schedule row displays the channel badge.
    const badge = container.querySelector('[data-ui-schedule-push-badge="ch-feishu-1"]');
    expect(badge).not.toBeNull();
    expect(badge?.textContent).toContain("飞书");

    // Create a new schedule bound to Feishu; QQ is excluded because it is passive-only.
    await click(container.querySelector("[data-ui-schedule-create]"));
    expect(document.querySelector("[data-ui-schedule-push-field]")).not.toBeNull();
    await setInputValue(document.querySelector('input[name="title"]'), "Evening News");
    await setInputValue(document.querySelector('textarea[name="prompt"]'), "Summarize AI news");
    await click(document.querySelector('[data-ui-select="pushChannelId"]'));
    expect(document.querySelector('[data-ui-select-option="ch-feishu-1"]')).not.toBeNull();
    expect(document.querySelector('[data-ui-select-option="ch-qq-1"]')).toBeNull();
    await click(document.querySelector('[data-ui-select-option="ch-feishu-1"]'));
    await click(document.querySelector('[data-ui-schedule-form] button[type="submit"]'));

    expect(setSchedulePush).toHaveBeenCalledWith({
      scheduleId: createdSummary.scheduleId,
      channelId: "ch-feishu-1",
    });

    // Removing the existing schedule clears its push binding.
    await click(container.querySelector(`[data-ui-schedule-menu="${existing.scheduleId}"]`));
    await click(document.querySelector(`[data-ui-schedule-remove="${existing.scheduleId}"]`));
    await click(document.querySelector("[data-ui-schedule-remove-confirm]"));
    expect(setSchedulePush).toHaveBeenCalledWith({
      scheduleId: existing.scheduleId,
      channelId: null,
    });
  });

  it("skips the next scheduled occurrence from the row menu and renders run output previews in history", async () => {
    const nextAt = Date.UTC(2026, 10, 27, 9, 0, 0);
    const schedule = makeSummary({
      scheduleId: "sched_skip_preview",
      title: "Morning Digest",
      revision: 4,
      status: {
        kind: "assistant.schedule-status",
        scheduleId: "sched_skip_preview",
        definitionRevision: 4,
        state: "scheduled",
        nextAt,
        lastOutcome: {
          kind: "skipped",
          occurrenceAt: Date.UTC(2026, 10, 26, 9, 0, 0),
          settledAt: Date.UTC(2026, 10, 26, 8, 30, 0),
          reason: "manual_skip",
        },
      },
    });
    const snapshot = createSnapshot([schedule]);
    const dispatched: Action[] = [];
    const dispatch: DispatchActionResult = async (action) => {
      dispatched.push(action);
      if (action.type === "skip-schedule-next") {
        return {
          ok: true,
          action: action.type,
          snapshot,
          output: {
            kind: "web.schedule-action",
            action: "skip-schedule-next",
            result: {
              kind: "assistant.schedule.next-skipped",
              scheduleId: schedule.scheduleId,
              occurrenceAt: nextAt,
              nextAt: nextAt + 86_400_000,
            },
          },
        } as ActionResult;
      }
      if (action.type === "list-schedule-runs") {
        return {
          ok: true,
          action: action.type,
          snapshot,
          output: {
            kind: "web.schedule-action",
            action: "list-schedule-runs",
            result: {
              kind: "assistant.schedule.runs",
              scheduleId: schedule.scheduleId,
              runs: [
                {
                  occurrenceAt: Date.UTC(2026, 10, 25, 9, 0, 0),
                  definitionRevision: 4,
                  triggerKind: "scheduled",
                  state: "submitted",
                  settledAt: Date.UTC(2026, 10, 25, 9, 0, 5),
                  sessionId: "ses_digest_1",
                  turnId: "turn_digest_1",
                  executionState: "succeeded",
                  outputPreview: "Top 3 headlines: Wanex P1 baseline shipped cleanly.",
                },
                {
                  occurrenceAt: Date.UTC(2026, 10, 26, 9, 0, 0),
                  definitionRevision: 4,
                  triggerKind: "scheduled",
                  state: "skipped",
                  settledAt: Date.UTC(2026, 10, 26, 8, 30, 0),
                  reason: "manual_skip",
                },
              ],
            },
          },
        } as ActionResult;
      }
      return { ok: true, action: action.type, snapshot } as ActionResult;
    };

    const container = await mount(
      <SchedulesSection
        scheduleSettings={snapshot.view.settings.schedules}
        snapshot={snapshot}
        dispatch={dispatch}
        onOpenSession={vi.fn()}
      />,
    );

    expect(container.textContent).toContain("manually skipped");

    // Open menu -> Skip next run
    await click(container.querySelector('[data-ui-schedule-menu="sched_skip_preview"]'));
    const skipItem = document.querySelector('[data-ui-schedule-skip-next="sched_skip_preview"]');
    expect(skipItem).not.toBeNull();
    await click(skipItem);

    expect(dispatched).toContainEqual({
      type: "skip-schedule-next",
      input: {
        scheduleId: "sched_skip_preview",
        expectedRevision: 4,
        occurrenceAt: nextAt,
      },
    });

    // Open Run history -> verify outputPreview and manual_skip rendering
    await click(container.querySelector('[data-ui-schedule-menu="sched_skip_preview"]'));
    await click(document.querySelector('[data-ui-schedule-history="sched_skip_preview"]'));

    const preview = document.querySelector("[data-ui-schedule-run-preview]");
    expect(preview).not.toBeNull();
    expect(preview?.textContent).toBe("Top 3 headlines: Wanex P1 baseline shipped cleanly.");
    expect(document.querySelector("[data-ui-schedule-history-list]")?.textContent).toContain(
      "manually skipped",
    );
  });

  it("parses web.assistant-library output for schedule assistant names", async () => {
    const withAssistant = makeSummary({
      scheduleId: "schedule_00000000000000000000000000000009",
      title: "Analyst brief",
      assistantId: "asst_analyst",
    });
    const snapshot = createSnapshot([withAssistant]);
    const dispatch: DispatchActionResult = async (action) => {
      if (action.type === "list-assistants") {
        return {
          ok: true,
          action: action.type,
          snapshot,
          output: {
            kind: "web.assistant-library",
            result: {
              kind: "assistant.library",
              available: true,
              assistants: [
                {
                  id: "asst_analyst",
                  revision: 1,
                  archived: false,
                  updatedAt: 1000,
                  name: "Research Analyst",
                  description: "Reads briefs",
                  identity: "",
                  workingRules: "",
                  access: "workspace",
                },
              ],
            },
          },
        } as ActionResult;
      }
      return { ok: true, action: action.type, snapshot } as ActionResult;
    };

    const container = await mount(
      <SchedulesSection
        scheduleSettings={snapshot.view.settings.schedules}
        snapshot={snapshot}
        dispatch={dispatch}
        onOpenSession={vi.fn()}
      />,
    );
    expect(container.textContent).toContain("Research Analyst");
  });
});
