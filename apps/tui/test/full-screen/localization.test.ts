import { describe, expect, it, vi } from "vite-plus/test";
import { visibleWidth, type SelectItem } from "@earendil-works/pi-tui";
import type {
  ConversationOperationReadModel,
  HomeReadModel,
  LanguagePreference,
  ResolveTrackedConversationRecoveryRequest,
} from "@wanex/assistant";
import type {
  SurfaceClientCommandEnvelope,
  SurfaceEvent,
  SurfaceEventListener,
} from "@wanex/assistant/surface";
import {
  createTuiFullScreen,
  type TuiFullScreenClient,
} from "../../src/full-screen/index.js";
import {
  TuiSelectOverlay,
  TuiApprovalOverlay,
  TuiInputOverlay,
} from "../../src/full-screen/components.js";
import { TuiRecoveryReviewOverlay } from "../../src/full-screen/conversation-control-components.js";
import { boundedTuiLines } from "../../src/full-screen/projection.js";
import { tuiSelectListTheme } from "../../src/full-screen/theme.js";
import {
  createScreenLocalization,
  screenEn,
  screenZhCN,
} from "../../src/i18n/screen.js";
import {
  screenToolTitle,
  screenToolPresentation,
} from "../../src/full-screen/activity.js";
import { TuiVirtualTerminal } from "./virtual-terminal.js";

describe("full-screen bilingual display", () => {
  it("has matching catalog keys and interpolation fields", () => {
    expect(Object.keys(screenZhCN).sort()).toEqual(
      Object.keys(screenEn).sort(),
    );
    const fields = (text: string) =>
      [...text.matchAll(/\{\{([^}]+)\}\}/gu)].map((match) => match[1]).sort();
    for (const key of Object.keys(screenEn) as (keyof typeof screenEn)[]) {
      expect(fields(screenZhCN[key]), key).toEqual(fields(screenEn[key]));
      expect(screenZhCN[key].length, key).toBeGreaterThan(0);
    }
  });

  it("isolates instances and keeps retained semantic notices live", () => {
    const chinese = createScreenLocalization("system", ["zh-Hans-CN"]);
    const english = createScreenLocalization("en", ["zh-CN"]);
    const notice = chinese.message("goalControlQuestion", {
      p0: chinese.message("pause"),
    });
    expect(chinese.text(notice)).toBe("暂停目标？");
    expect(english.t("ready")).toBe("Ready");
    chinese.setLanguage("en");
    expect(chinese.text(notice)).toBe("Pause Goal?");
    expect(english.locale).toBe("en");
    expect(english.number(12345)).toBe(
      new Intl.NumberFormat("en").format(12345),
    );
  });

  it("changes localized labels without changing selection, control escaping, or opaque values", () => {
    const screen = createScreenLocalization("en");
    const selected: SelectItem[] = [];
    const maliciousValue = "publish:\u001b]0;do-not-run\u0007";
    const items: SelectItem[] = [
      {
        value: "first",
        get label() {
          return screen.t("close");
        },
      },
      {
        value: maliciousValue,
        get label() {
          return `${screen.t("executeCommand")}\u001b]0;bad\u0007\n尾部`;
        },
      },
    ];
    const overlay = new TuiSelectOverlay(
      () => screen.t("assistantCommands"),
      items,
      {
        selectedIndex: 0,
        theme: tuiSelectListTheme,
        onSelect: (item) => selected.push(item),
        onCancel() { },
      },
      screen,
    );
    overlay.handleInput("\u001b[B");
    screen.setLanguage("zh-CN");
    for (const width of [24, 32, 48, 96]) {
      const lines = overlay.render(width);
      expect(lines.join("\n")).toContain("执行命令");
      expect(lines.join("\n")).not.toContain("\u001b]");
      expect(lines.every((line) => visibleWidth(line) <= width)).toBe(true);
    }
    overlay.handleInput("\r");
    expect(selected).toEqual([items[1]]);
    expect(selected[0]?.value).toBe(maliciousValue);
  });

  it("renders Chinese approval/recovery controls and never invents a retry for unknown effects", () => {
    const screen = createScreenLocalization("zh-CN");
    const decisions: string[] = [];
    const approval = new TuiApprovalOverlay(
      {
        title: "Deploy /literal/path\u001b]0;unsafe\u0007",
        summary: "model summary unchanged",
        details: [],
        approveAvailable: true,
        denyAvailable: true,
        decide: (value) => decisions.push(value),
        dismiss() { },
      },
      screen,
    );
    expect(approval.render(80).join("\n")).toContain("工具审批");
    approval.handleInput("\u001b[C");
    screen.setLanguage("en");
    approval.handleInput("\r");
    expect(decisions).toEqual(["deny"]);
    screen.setLanguage("zh-CN");
    const item = recoveryOperation().recovery!.items[0]!;
    const actions: unknown[] = [];
    const recovery = new TuiRecoveryReviewOverlay(
      {
        items: [item],
        terminalRows: () => 32,
        theme: tuiSelectListTheme,
        onAction: (value) => actions.push(value),
        onCancel() { },
      },
      screen,
    );
    const text = recovery.render(100).join("\n");
    expect(text).toContain("Wanex 不会自动重放");
    expect(text).toContain("非幂等");
    expect(text).not.toContain("重试");
    expect(text).toContain(item.evidence.message);
    recovery.handleInput("\u001b[B");
    screen.setLanguage("en");
    recovery.handleInput("\r");
    expect(actions).toEqual([{ item, decision: "confirm_failed" }]);
  });

  it("updates retained validation errors without rerunning the input action", () => {
    const screen = createScreenLocalization("en");
    const submit = vi.fn(() => screen.message("validJSONIsRequired"));
    const overlay = new TuiInputOverlay(
      { title: "Literal schema", onSubmit: submit, onCancel() { } },
      screen,
    );
    overlay.handleInput("{");
    overlay.handleInput("\r");
    expect(overlay.render(80).join("\n")).toContain("valid JSON is required");
    screen.setLanguage("zh-CN");
    expect(overlay.render(80).join("\n")).toContain("必须提供有效的 JSON");
    expect(submit).toHaveBeenCalledTimes(1);
  });

  it("uses typed activity semantics but preserves external text and literal paths", () => {
    const screen = createScreenLocalization("zh-CN");
    const tool = {
      title: "External English",
      titleMessage: { code: "read_file" } as const,
    };
    expect(screenToolTitle(tool, screen)).toBe("读取文件");
    expect(screenToolTitle({ title: "External English" }, screen)).toBe(
      "External English",
    );
    const messages = {
      summary: { code: "read_file" } as const,
      details: [
        {
          label: { type: "message", message: { code: "output" } } as const,
          value: { type: "text", text: "/tmp/Ready.ts English" } as const,
        },
      ],
    };
    expect(screenToolPresentation(undefined, messages, screen)).toEqual({
      summary: "读取文件",
      details: [{ label: "输出", value: "/tmp/Ready.ts English" }],
    });
    screen.setLanguage("en");
    expect(screenToolTitle(tool, screen)).toBe("Read file");
  });

  it.each([
    ["\u001bOS", "Create Plan", "创建计划"],
    ["\u001b[15~", "Create Goal", "创建目标"],
    ["\u001b[17~", "Side Query", "临时提问"],
  ])(
    "keeps an open %s form and its draft while repainting",
    async (key, englishTitle, chineseTitle) => {
      const fixture = createFixture("en");
      const terminal = new TuiVirtualTerminal(100, 28);
      const handle = createTuiFullScreen({ client: fixture.client, terminal });
      try {
        await handle.start();
        terminal.sendInput(key);
        expect(await terminal.text()).toContain(englishTitle);
        terminal.sendInput("literal form draft /tmp/Ready.ts");
        const counts = fixture.readCounts();
        const workflows = fixture.workflowCounts();
        await handle.setLanguage("zh-CN");
        expect(await terminal.text()).toContain(chineseTitle);
        expect(await terminal.text()).toContain(
          "literal form draft /tmp/Ready.ts",
        );
        expect(fixture.readCounts()).toEqual(counts);
        expect(fixture.workflowCounts()).toEqual(workflows);
        terminal.sendInput(" continued");
        expect(await terminal.text()).toContain(
          "literal form draft /tmp/Ready.ts continued",
        );
      } finally {
        await handle.stop();
      }
    },
  );

  it("restores persisted Chinese before rendering and uses device candidates for old preferences", async () => {
    for (const preference of ["zh-CN", undefined] as const) {
      const fixture = createFixture(preference);
      const terminal = new TuiVirtualTerminal(70, 18);
      const handle = createTuiFullScreen({
        client: fixture.client,
        terminal,
        clientLanguages: ["zh-Hans-CN"],
      });
      try {
        await handle.start();
        const text = await terminal.text();
        expect(text).toContain("就绪");
        expect(text).toContain("Literal model output: Ready /tmp/model.ts");
        expect(text).not.toContain("Literal model output: 就绪");
        expect(fixture.updatePreferences).not.toHaveBeenCalled();
      } finally {
        await handle.stop();
      }
    }
  });

  it("switches during streaming without reads, subscriptions, model replay, or draft loss", async () => {
    const fixture = createFixture("en", operation());
    const terminal = new TuiVirtualTerminal(80, 22);
    const handle = createTuiFullScreen({ client: fixture.client, terminal });
    try {
      await handle.start();
      terminal.sendInput("draft 中文 /tmp/Ready.ts");
      fixture.delta(1, "Ready model delta ");
      const counts = fixture.readCounts();
      const before = handle.state();
      await handle.setLanguage("zh-CN");
      expect(fixture.readCounts()).toEqual(counts);
      expect(fixture.subscribe).toHaveBeenCalledTimes(1);
      expect(fixture.unsubscribe).not.toHaveBeenCalled();
      expect(handle.state().draft).toBe(before.draft);
      expect(handle.state().operation).toBe(before.operation);
      expect(handle.state().transientAssistantText).toBe(
        before.transientAssistantText,
      );
      expect(terminal.lifecycle()).toEqual({
        active: true,
        drainCount: 0,
        stopCount: 0,
      });
      fixture.delta(2, "after change");
      expect(handle.state().transientAssistantText).toBe(
        "Ready model delta after change",
      );
      expect(await terminal.text()).toContain("正在输出");
      expect(await terminal.text()).toContain("Ready model delta after change");
      terminal.sendInput(" continued");
      expect(handle.state().draft).toBe("draft 中文 /tmp/Ready.ts continued");
    } finally {
      await handle.stop();
    }
    expect(fixture.unsubscribe).toHaveBeenCalledTimes(1);
  });

  it("keeps an invocation override until explicit choice, then observes remote preferences", async () => {
    const fixture = createFixture("en");
    const terminal = new TuiVirtualTerminal(80, 20);
    const handle = createTuiFullScreen({
      client: fixture.client,
      terminal,
      language: "zh-CN",
    });
    try {
      await handle.start();
      expect(await terminal.text()).toContain("就绪");
      fixture.setRemotePreferences({
        theme: "dark",
        density: "compact",
        language: "en",
      });
      await handle.refresh();
      expect(await terminal.text()).toContain("就绪");
      fixture.emitPreferences();
      expect(await terminal.text()).toContain("就绪");
      await handle.setLanguage("zh-CN");
      expect(fixture.updatePreferences.mock.calls[0]?.[0]).toEqual({
        preferences: { language: "zh-CN" },
      });
      expect(fixture.preferences()).toEqual({
        theme: "dark",
        density: "compact",
        language: "zh-CN",
      });
      fixture.setRemotePreferences({ language: "en" });
      await handle.refresh();
      expect(await terminal.text()).toContain("Ready");
      expect(await terminal.text()).not.toContain("就绪");
      expect(fixture.subscribe).toHaveBeenCalledTimes(1);
      fixture.setRemotePreferences({ language: "zh-CN" });
      await handle.refresh();
      expect(await terminal.text()).toContain("就绪");
    } finally {
      await handle.stop();
    }
  });

  it("adopts language event snapshots without canonical reads or stream resets", async () => {
    const fixture = createFixture("en", operation());
    fixture.publishPreferenceEvents();
    const terminal = new TuiVirtualTerminal(100, 22);
    const handle = createTuiFullScreen({ client: fixture.client, terminal });
    try {
      await handle.start();
      terminal.sendInput("event-safe draft");
      fixture.delta(1, "retained streaming text");
      const reads = fixture.readCounts();
      await handle.setLanguage("zh-CN");
      expect(fixture.readCounts()).toEqual(reads);
      expect(handle.state().transientAssistantText).toBe("retained streaming text");
      expect(handle.state().draft).toBe("event-safe draft");
      expect(await terminal.text()).toContain("正在输出");
      fixture.setRemotePreferences({ language: "en" });
      fixture.emitPreferences();
      expect(await terminal.text()).toContain("Streaming");
      expect(handle.state().transientAssistantText).toBe("retained streaming text");
      expect(fixture.readCounts()).toEqual(reads);
      expect(fixture.subscribe).toHaveBeenCalledTimes(1);
    } finally { await handle.stop(); }
  });

  it("keeps a failed invocation override and clears it after an F9 choice", async () => {
    const fixture = createFixture("en");
    const terminal = new TuiVirtualTerminal(100, 22);
    const handle = createTuiFullScreen({ client: fixture.client, terminal, language: "zh-CN" });
    try {
      await handle.start();
      fixture.failSave();
      await handle.setLanguage("en");
      fixture.emitPreferences();
      expect(await terminal.text()).toContain("Enter 提交");
      fixture.allowSave();
      terminal.sendInput("\u001b[20~");
      expect(await terminal.text()).toContain("语言");
      terminal.sendInput("\u001b[A");
      terminal.sendInput("\r");
      await vi.waitFor(() => expect(fixture.updatePreferences).toHaveBeenCalledTimes(2));
      expect(fixture.updatePreferences.mock.calls[1]?.[0]).toEqual({ preferences: { language: "en" } });
      expect(await terminal.text()).toContain("Enter submit");
      fixture.setRemotePreferences({ language: "zh-CN" });
      fixture.emitPreferences();
      expect(await terminal.text()).toContain("Enter 提交");
    } finally { await handle.stop(); }
  });

  it("keeps a recovery form and exact observation payload across a language picker", async () => {
    const fixture = createFixture("en", recoveryOperation());
    const terminal = new TuiVirtualTerminal(110, 34);
    const handle = createTuiFullScreen({ client: fixture.client, terminal });
    try {
      await handle.start();
      terminal.sendInput("\u001b");
      terminal.sendInput("composer draft survives");
      terminal.sendInput("\u001b[18~");
      terminal.sendInput("\r");
      terminal.sendInput("\u0015");
      terminal.sendInput("operator observation /tmp/Ready.ts");
      const counts = fixture.readCounts();
      terminal.sendInput("\u001b[20~");
      expect(await terminal.text()).toContain("Language");
      terminal.sendInput("\u001b[B");
      terminal.sendInput("\r");
      await vi.waitFor(() =>
        expect(fixture.updatePreferences).toHaveBeenCalledTimes(1),
      );
      expect(await terminal.text()).toContain("1/2 原因");
      expect(await terminal.text()).toContain(
        "operator observation /tmp/Ready.ts",
      );
      expect(fixture.readCounts()).toEqual(counts);
      expect(fixture.resolveRecovery).not.toHaveBeenCalled();
      terminal.sendInput("\r");
      terminal.sendInput("\u0015");
      terminal.sendInput('{"literal":"Ready","path":"/tmp/Ready.ts"}');
      terminal.sendInput("\r");
      expect(await terminal.text()).toContain("确认成功？");
      await handle.setLanguage("en");
      expect(await terminal.text()).toContain("Confirm succeeded?");
      terminal.sendInput("\r");
      await vi.waitFor(() =>
        expect(fixture.resolveRecovery).toHaveBeenCalledTimes(1),
      );
      expect(fixture.resolveRecovery.mock.calls[0]?.[0]).toEqual({
        sessionId: "session-test",
        recoveryId: "opaque-recovery",
        expectedRecoveryRevision: 7,
        decision: "confirm_succeeded",
        reason: "operator observation /tmp/Ready.ts",
        content: [
          { type: "json", value: { literal: "Ready", path: "/tmp/Ready.ts" } },
        ],
      });
      expect(handle.state().draft).toBe("composer draft survives");
    } finally {
      await handle.stop();
    }
  });

  it("fences an old canonical refresh after a newer language save without extra reads", async () => {
    const fixture = createFixture("en", operation());
    const terminal = new TuiVirtualTerminal(90, 22);
    const handle = createTuiFullScreen({ client: fixture.client, terminal });
    try {
      await handle.start();
      terminal.sendInput("draft retained across stale refresh");
      const gate = fixture.deferNextAttachments();
      const oldRefresh = handle.refresh();
      await gate.entered;
      const reads = fixture.readCounts();
      fixture.setRemotePreferences({ theme: "dark", density: "compact" });
      await handle.setLanguage("zh-CN");
      expect(await terminal.text()).toContain("就绪");
      gate.release();
      await oldRefresh;
      expect(await terminal.text()).toContain("就绪");
      expect(handle.state().draft).toBe("draft retained across stale refresh");
      expect(fixture.readCounts()).toEqual(reads);
      expect(fixture.subscribe).toHaveBeenCalledTimes(1);
      expect(fixture.updatePreferences.mock.calls).toEqual([
        [{ preferences: { language: "zh-CN" } }],
      ]);
      fixture.setRemotePreferences({ language: "en" });
      await handle.refresh();
      expect(await terminal.text()).toContain("Ready");
    } finally {
      await handle.stop();
    }
  });

  it("retains failure notices and rolls back preference failures without extra work", async () => {
    const fixture = createFixture("en");
    const terminal = new TuiVirtualTerminal(90, 20);
    const handle = createTuiFullScreen({ client: fixture.client, terminal });
    try {
      await handle.start();
      terminal.sendInput("\u000e");
      expect(handle.state().errorMessage).toBe(
        "Queue after current requires active work",
      );
      const counts = fixture.readCounts();
      await handle.setLanguage("zh-CN");
      expect(handle.state().errorMessage).toBe("当前有任务运行时才能排队");
      fixture.failSave();
      await handle.setLanguage("en");
      expect(handle.state().errorMessage).toBe(
        "无法保存语言偏好：literal backend diagnostic Ready",
      );
      expect(fixture.readCounts()).toEqual(counts);
      expect(await terminal.text()).toContain("Enter 提交");
    } finally {
      await handle.stop();
    }
  });

  it("routes literal command IDs and keeps a rejected command notice live without re-preview", async () => {
    const fixture = createFixture("en");
    const terminal = new TuiVirtualTerminal(110, 24);
    const handle = createTuiFullScreen({ client: fixture.client, terminal });
    try {
      await handle.start();
      terminal.sendInput("\u0010");
      expect(await terminal.text()).toContain("Literal command title");
      terminal.sendInput("\r");
      await vi.waitFor(() =>
        expect(fixture.previewCommand).toHaveBeenCalledTimes(1),
      );
      expect(fixture.previewCommand.mock.calls[0]?.[0]).toEqual({
        commandId: "literal.command.Ready",
      });
      await vi.waitFor(() => expect(handle.state().busy).toBe(false));
      expect(handle.state().errorMessage).toBe("raw provider diagnostic Ready");
      const workflows = fixture.workflowCounts();
      const reads = fixture.readCounts();
      await handle.setLanguage("zh-CN");
      expect(handle.state().errorMessage).toBe(
        "请先连接可用的模型提供方：raw provider diagnostic Ready",
      );
      expect(fixture.workflowCounts()).toEqual(workflows);
      expect(fixture.readCounts()).toEqual(reads);
    } finally {
      await handle.stop();
    }
  });

  it("escapes CJK/control-heavy text and respects terminal display widths", () => {
    for (const width of [1, 7, 24, 48]) {
      const lines = boundedTuiLines(
        "中文 /literal/path\u001b]0;unsafe\u0007\n保留 model Ready 👩‍💻",
        width,
        30,
      );
      expect(lines.every((line) => visibleWidth(line) <= width)).toBe(true);
      expect(lines.join("\n")).not.toContain("\u001b]");
    }
  });
});

function operation(): ConversationOperationReadModel {
  return {
    kind: "assistant.conversation-operation",
    operationId: "operation-test",
    sessionId: "session-test",
    state: "running",
    createdAt: 1,
    updatedAt: 2,
    transcript: { rows: [], totalRows: 0, truncated: false },
    capabilities: {
      cancellable: true,
      regeneratable: false,
      steerable: true,
      terminal: false,
    },
  };
}

function recoveryOperation(): ConversationOperationReadModel {
  return {
    ...operation(),
    state: "recovery_required",
    capabilities: {
      cancellable: false,
      regeneratable: false,
      steerable: false,
      terminal: false,
    },
    recovery: {
      truncated: false,
      items: [
        {
          recoveryId: "opaque-recovery",
          recoveryRevision: 7,
          tool: {
            name: "remote_write",
            title: "Remote Ready deployment",
            risk: "external",
            idempotent: false,
          },
          evidence: {
            message: "Unknown outcome, literal Ready evidence",
            messageTruncated: false,
          },
          attemptCount: 1,
          attempts: [],
          attemptsTruncated: false,
          availableDecisions: [
            "confirm_succeeded",
            "confirm_failed",
            "abandon_turn",
          ],
        },
      ],
    },
  };
}

function ok<T>(
  command: SurfaceClientCommandEnvelope<T>["command"],
  value: T,
): SurfaceClientCommandEnvelope<T> {
  return {
    ok: true,
    command,
    value,
    event: {
      id: `event-${command}`,
      sequence: 1,
      type: "assistant.surface.command_completed",
      command,
      at: 1,
    },
  };
}

function createFixture(
  language?: LanguagePreference,
  initialOperation?: ConversationOperationReadModel,
) {
  // Only the home fields consumed by this terminal slice are relevant to these isolated tests.
  let home = {
    kind: "assistant.home",
    state: {
      selection: { kind: "session", sessionId: "session-test" },
      layout: "single",
      mode: "chat",
      preferences: {
        theme: "system",
        density: "comfortable",
        ...(language === undefined ? {} : { language }),
      },
    },
    assistant: {
      sessions: {
        recent: [
          {
            sessionId: "session-test",
            title: "Literal project",
            status: "active",
            kind: "conversation",
          },
        ],
      },
    },
    providerReadiness: { canRun: true },
  } as unknown as HomeReadModel;
  let current = initialOperation;
  let listener: SurfaceEventListener | undefined;
  let fail = false;
  let publishPreferences = false;
  let eventSequence = 0;
  let nextAttachments:
    { readonly entered: () => void; readonly wait: Promise<void>; } | undefined;
  const unsubscribe = vi.fn();
  const subscribe = vi.fn((next: SurfaceEventListener) => {
    listener = next;
    return unsubscribe;
  });
  const readHome = vi.fn(async () => ok("readHome", home));
  const readOperation = vi.fn(async () =>
    ok(
      "readTrackedConversationOperation",
      current === undefined
        ? {
          kind: "assistant.conversation-operation.untracked",
          sessionId: "session-test",
          message: "No work",
        }
        : {
          kind: "assistant.conversation-operation.found",
          operation: current,
        },
    ),
  );
  const readTranscript = vi.fn(async () =>
    ok("readSessionTranscript", {
      kind: "assistant.session-transcript.found",
      transcript: {
        rows: [
          {
            role: "assistant",
            status: "completed",
            parts: [
              {
                type: "text",
                text: "Literal model output: Ready /tmp/model.ts",
              },
            ],
          },
        ],
        totalRows: 1,
        truncated: false,
      },
    }),
  );
  const readAttachments = vi.fn(async () => {
    const gate = nextAttachments;
    nextAttachments = undefined;
    if (gate !== undefined) {
      gate.entered();
      await gate.wait;
    }
    return ok("readConversationAttachments", { attachments: [] });
  });
  const updatePreferences = vi.fn(
    async (request: {
      readonly preferences: Partial<HomeReadModel["state"]["preferences"]>;
    }) => {
      if (fail)
        return {
          ok: false,
          error: { message: "literal backend diagnostic Ready" },
        };
      home = {
        ...home,
        state: {
          ...home.state,
          preferences: { ...home.state.preferences, ...request.preferences },
        },
      };
      const result = ok("updatePreferences", home.state);
      if (!publishPreferences) return result;
      const event = preferenceEvent("assistant.surface.command_completed");
      listener?.(event);
      listener?.(preferenceEvent("assistant.surface.state_changed"));
      return { ...result, event };
    },
  );
  const resolveRecovery = vi.fn(
    async (request: ResolveTrackedConversationRecoveryRequest) => {
      current = { ...operation(), state: "queued" };
      return ok("resolveTrackedConversationRecovery", {
        kind: "assistant.conversation-recovery.resolved",
        decision: request.decision,
        operation: {
          kind: "assistant.conversation-operation.found",
          operation: current,
        },
      });
    },
  );
  const readPlan = vi.fn(async () =>
    ok("readPlanProposal", { kind: "assistant.plan-proposal.no-selection" }),
  );
  const readGoal = vi.fn(async () =>
    ok("readGoal", {
      kind: "assistant.goal.missing",
      sessionId: "session-test",
    }),
  );
  const readCommands = vi.fn(async () =>
    ok("readAssistantCommands", {
      commands: [
        {
          id: "literal.command.Ready",
          title: "Literal command title",
          paletteVisibility: "visible",
          sourceKind: "plugin",
          sourceScope: "session",
          trust: "trusted",
        },
      ],
    }),
  );
  const previewCommand = vi.fn(
    async (request: { readonly commandId: string; }) =>
      ok("previewAssistantCommandInvocation", {
        kind: "rejected",
        commandId: request.commandId,
        reason: "provider_not_ready",
        message: "raw provider diagnostic Ready",
      }),
  );
  const client = {
    readHome,
    readTrackedConversationOperation: readOperation,
    readSessionTranscript: readTranscript,
    readConversationAttachments: readAttachments,
    subscribeSurfaceEvents: subscribe,
    updatePreferences,
    resolveTrackedConversationRecovery: resolveRecovery,
    readPlanProposal: readPlan,
    readGoal,
    readAssistantCommands: readCommands,
    previewAssistantCommandInvocation: previewCommand,
  } as unknown as TuiFullScreenClient;
  return {
    client,
    subscribe,
    unsubscribe,
    updatePreferences,
    resolveRecovery,
    previewCommand,
    readCounts: () => [
      readHome.mock.calls.length,
      readOperation.mock.calls.length,
      readTranscript.mock.calls.length,
      readAttachments.mock.calls.length,
    ],
    workflowCounts: () => [
      readPlan.mock.calls.length,
      readGoal.mock.calls.length,
      resolveRecovery.mock.calls.length,
      readCommands.mock.calls.length,
      previewCommand.mock.calls.length,
    ],
    failSave: () => {
      fail = true;
    },
    allowSave: () => { fail = false; },
    preferences: () => home.state.preferences,
    publishPreferenceEvents: () => { publishPreferences = true; },
    emitPreferences: () => listener?.(preferenceEvent("assistant.surface.state_changed")),
    setRemotePreferences(
      preferences: Partial<HomeReadModel["state"]["preferences"]>,
    ) {
      home = {
        ...home,
        state: {
          ...home.state,
          preferences: { ...home.state.preferences, ...preferences },
        },
      };
    },
    deferNextAttachments() {
      let entered!: () => void;
      let release!: () => void;
      const enteredPromise = new Promise<void>((resolve) => {
        entered = resolve;
      });
      const wait = new Promise<void>((resolve) => {
        release = resolve;
      });
      nextAttachments = { entered, wait };
      return { entered: enteredPromise, release };
    },
    delta(sequence: number, text: string) {
      eventSequence = Math.max(eventSequence, sequence);
      listener?.({
        sequence,
        type: "assistant.surface.conversation.assistant-part-delta",
        conversation: {
          kind: "assistant.conversation.assistant-part-delta",
          sessionId: "session-test",
          operationId: "operation-test",
          partType: "text",
          text,
        },
      } as unknown as SurfaceEvent);
    },
  };
  function preferenceEvent(type: SurfaceEvent["type"]): SurfaceEvent {
    const sequence = ++eventSequence;
    return { id: `preference-${sequence}`, sequence, type, command: "updatePreferences", at: sequence, state: home.state };
  }
}
