import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it, vi } from "vite-plus/test";
import { createScheduleService } from "@wanex/assistant/schedule";
import type { JsonValue } from "@wanex/protocol";
import type { ToolDefinition } from "@wanex/runtime/tools";
import { createStorageTestStore, type StorageTestStore } from "@wanex/storage/testing";
import { createStoredAssistantLibrary } from "../src/assistants/store.js";
import { scheduledAssistantContext } from "../src/assistants/conversation.js";
import { createLocalScheduleAdapter } from "../src/schedule/adapter.js";
import { deliverLocalScheduleOccurrence } from "../src/schedule/delivery.js";
import type { LocalScheduleAdapter } from "../src/schedule/model.js";
import { createListSchedulesTool, createManageScheduleTool } from "../src/schedule/tool.js";

const serviceBin = join(
  import.meta.dirname,
  `../../../target/debug/wanex-system-service${process.platform === "win32" ? ".exe" : ""}`,
);
const tempDirs: string[] = [];
const stores: StorageTestStore[] = [];
const adapters: LocalScheduleAdapter[] = [];

afterEach(async () => {
  while (adapters.length > 0) adapters.pop()?.dispose();
  while (stores.length > 0) await stores.pop()?.dispose();
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop();
    if (dir !== undefined) await rm(dir, { recursive: true, force: true });
  }
});

async function createHarness() {
  const storeDir = await mkdtemp(join(tmpdir(), "wanex-schedule-tool-"));
  tempDirs.push(storeDir);
  const storage = createStorageTestStore({
    kind: "local-system-service",
    mode: "oneshot",
    storeDir,
    serviceBin,
  });
  stores.push(storage);
  const adapter = createLocalScheduleAdapter({ storage, now: () => 1_760_000_000_000 });
  adapters.push(adapter);
  const service = createScheduleService({ port: adapter.port });
  const assistants = createStoredAssistantLibrary(storage);
  return { storage, adapter, schedules: service.commands, assistants, disposeService: () => service.dispose() };
}

function invokeTool(tool: ToolDefinition, toolCallId: string, input: JsonValue) {
  return tool.invoke({
    principalId: "p",
    sessionId: "ses_chat_1",
    inputId: "in_1",
    turnId: "turn_chat_1",
    attemptId: "att_1",
    toolCallId,
    toolName: tool.name,
    idempotencyKey: `idem:${toolCallId}`,
    input,
    signal: new AbortController().signal,
    resources: {} as never,
  });
}

describe("Phase 2052: Schedule assistant binding & conversational schedule tools", () => {
  it("lists, creates, updates, toggles, and deletes schedules through first-party tools with assistant validation", async () => {
    const { storage, schedules, assistants, disposeService } = await createHarness();
    try {
      const saved = await assistants.save({
        id: "asst_ops",
        expectedRevision: null,
        definition: {
          name: "Ops Reviewer",
          description: "Reviews daily operations",
          identity: "You are a concise operations reviewer.",
          workingRules: "Report blockers first.",
          access: "read_only",
        },
        archived: false,
      });
      expect(saved.kind).toBe("assistant.saved");

      const listTool = createListSchedulesTool({ getSchedules: () => schedules });
      const manageTool = createManageScheduleTool({
        getSchedules: () => schedules,
        storage,
        sessionId: "ses_chat_1",
        turnId: "turn_chat_1",
      });

      // Reject nonexistent assistant
      const badAssistant = await invokeTool(manageTool, "call_bad", {
        operation: "create",
        prompt: "Check alerts",
        trigger: { kind: "cron", expression: "0 9 * * *", timeZone: "UTC" },
        assistantId: "asst_missing",
      });
      expect(badAssistant.outcome).toBe("failed");

      // Create with valid assistant + reuseCurrentSession
      const created = await invokeTool(manageTool, "call_create_1", {
        operation: "create",
        title: "Morning Ops",
        prompt: "Summarize overnight alerts",
        trigger: { kind: "cron", expression: "0 9 * * *", timeZone: "UTC" },
        reuseCurrentSession: true,
        assistantId: "asst_ops",
      });
      expect(created.outcome).toBe("succeeded");
      const createdResult = (created.outcome === "succeeded" ? created.content[0] : undefined) as {
        type: "json";
        value: { kind: string; definition: { scheduleId: string; revision: number; assistantId?: string; sessionPolicy: { kind: string; sessionId?: string } } };
      };
      expect(createdResult.value.kind).toBe("assistant.schedule.applied");
      expect(createdResult.value.definition.assistantId).toBe("asst_ops");
      expect(createdResult.value.definition.sessionPolicy).toEqual({ kind: "reuse", sessionId: "ses_chat_1" });
      const scheduleId = createdResult.value.definition.scheduleId;

      // List returns summary with assistantId
      const listed = await invokeTool(listTool, "call_list_1", { operation: "list" });
      expect(listed.outcome).toBe("succeeded");
      const listJson = (listed.outcome === "succeeded" ? listed.content[0] : undefined) as {
        type: "json";
        value: { schedules: { scheduleId: string; assistantId?: string }[] };
      };
      expect(listJson.value.schedules).toEqual([
        expect.objectContaining({ scheduleId, assistantId: "asst_ops" }),
      ]);

      // Update clears assistantId when null is passed
      const updated = await invokeTool(manageTool, "call_update_1", {
        operation: "update",
        scheduleId,
        expectedRevision: 1,
        title: "Morning Ops v2",
        assistantId: null,
      });
      expect(updated.outcome).toBe("succeeded");
      const readAfterUpdate = await schedules.readDefinition({ scheduleId });
      expect(readAfterUpdate.kind).toBe("assistant.schedule.found");
      if (readAfterUpdate.kind === "assistant.schedule.found") {
        expect(readAfterUpdate.definition.title).toBe("Morning Ops v2");
        expect(readAfterUpdate.definition.assistantId).toBeUndefined();
        expect(readAfterUpdate.definition.revision).toBe(2);
      }

      // Pause and remove
      const paused = await invokeTool(manageTool, "call_pause_1", {
        operation: "set_enabled",
        scheduleId,
        expectedRevision: 2,
        enabled: false,
      });
      expect(paused.outcome).toBe("succeeded");

      const removed = await invokeTool(manageTool, "call_remove_1", {
        operation: "remove",
        scheduleId,
        expectedRevision: 3,
      });
      expect(removed.outcome).toBe("succeeded");
      await expect(schedules.readDefinition({ scheduleId })).resolves.toMatchObject({
        kind: "assistant.schedule.missing",
      });
    } finally {
      disposeService();
    }
  });

  it("binds scheduled turns to the assistant's immutable version and rejects delivery when archived", async () => {
    const { storage, adapter, schedules, assistants, disposeService } = await createHarness();
    try {
      const saved = await assistants.save({
        id: "asst_analyst",
        expectedRevision: null,
        definition: {
          name: "Daily Analyst",
          description: "Analyzes metrics",
          identity: "You are a sharp metrics analyst.",
          workingRules: "Use bullet points only.",
          access: "workspace",
        },
        archived: false,
      });
      expect(saved.kind).toBe("assistant.saved");

      const created = await schedules.createDefinition({
        definition: {
          title: "Metrics Digest",
          prompt: "Check KPIs",
          enabled: true,
          trigger: { kind: "once", at: 1_760_000_000_000 },
          sessionPolicy: { kind: "isolated" },
          modelPolicy: { kind: "active" },
          assistantId: "asst_analyst",
        },
        idempotencyKey: "sched_analyst_1",
      });
      expect(created.kind).toBe("assistant.schedule.applied");
      if (created.kind !== "assistant.schedule.applied" || created.operation !== "create") return;
      const definition = created.definition;

      await storage.createSession({
        id: "ses_schedule_test",
        title: "Metrics Digest",
      });

      const signal = new AbortController().signal;
      // Admission phase resolves v1 of asst_analyst
      const admitted = await scheduledAssistantContext(
        storage,
        (scheduleId) => adapter.port.readDefinition(scheduleId),
        {
          phase: "admission",
          sessionId: "ses_schedule_test",
          inputId: "in_sched_1",
          turnId: "turn_sched_1",
          signal,
          origin: {
            kind: "scheduler",
            sourceRef: definition.scheduleId,
            metadata: { scheduleId: definition.scheduleId, tickId: "tick_1" },
          },
        },
      );
      expect(admitted?.definition.id).toBe("asst_analyst");
      expect(admitted?.definition.revision).toBe(1);
      expect(admitted?.text).toContain("sharp metrics analyst");
      expect(admitted?.text).toContain("personal user memory is not included");
      expect(admitted?.condition.key).toBe("assistant.library.version.asst_analyst.1");

      // Mutate and archive the assistant AFTER admission
      await assistants.save({
        id: "asst_analyst",
        expectedRevision: 1,
        definition: {
          name: "Daily Analyst Edited",
          description: "Changed",
          identity: "Changed identity",
          workingRules: "Changed rules",
          access: "read_only",
        },
        archived: true,
      });

      // Replay with the frozen executionBinding STILL resolves exact v1!
      const replayed = await scheduledAssistantContext(
        storage,
        (scheduleId) => adapter.port.readDefinition(scheduleId),
        {
          phase: "execution",
          sessionId: "ses_schedule_test",
          inputId: "in_sched_1",
          turnId: "turn_sched_1",
          signal,
          origin: {
            kind: "scheduler",
            sourceRef: definition.scheduleId,
            metadata: { scheduleId: definition.scheduleId, tickId: "tick_1" },
          },
          executionBinding: {
            modelEndpointId: "ep_default",
            admissionConditions: [admitted!.condition],
          } as never,
        },
      );
      expect(replayed?.definition.revision).toBe(1);
      expect(replayed?.definition.name).toBe("Daily Analyst");

      // Delivery rejects once the assistant is archived
      const claimed = await adapter.claimOccurrence({
        scheduleId: definition.scheduleId,
        expectedDefinitionRevision: definition.revision,
        occurrenceAt: 1_760_000_000_000,
      });
      expect(claimed.kind).toBe("local.schedule-occurrence.claimed");
      if (claimed.kind !== "local.schedule-occurrence.claimed") return;
      const submitSpy = vi.fn();
      const delivered = await deliverLocalScheduleOccurrence({
        adapter,
        storage,
        occurrence: claimed.occurrence,
        submitScheduledTick: submitSpy,
        now: () => 1_760_000_000_000,
      });
      expect(delivered.kind).toBe("retry_scheduled");
      expect(submitSpy).not.toHaveBeenCalled();
    } finally {
      disposeService();
    }
  });
});
