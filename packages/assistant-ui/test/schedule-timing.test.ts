import { expect, it } from "vite-plus/test";
import { nextOccurrenceAfter } from "@wanex/assistant/schedule/occurrence";
import type { ScheduleDefinition, ScheduleTrigger } from "@wanex/assistant";
import { definitionFromForm, duplicateFormFromDefinition, endsAtFromForm, formFromDefinition } from "../src/ui/settings/schedule-draft.js";
import { finalizeTimeInput, normalizeTimeInput } from "../src/ui/settings/schedule-timing.js";

function edit(trigger: ScheduleTrigger) {
  const definition: ScheduleDefinition = {
    kind: "assistant.schedule-definition", scheduleId: "schedule", revision: 5, createdAt: 1, updatedAt: 2,
    prompt: "Example", enabled: true, sessionPolicy: { kind: "isolated" }, modelPolicy: { kind: "active" },
    misfirePolicy: "skip", overlapPolicy: "skip_if_running", trigger,
  };
  return formFromDefinition(definition);
}
const timezone = "Asia/Shanghai";
it("uses the same occurrence as dispatch on either side of the selected minute", () => {
  const trigger = definitionFromForm({ ...edit({ kind: "cron", expression: "0 9 * * *", timeZone: timezone }), time: "15:36" }).trigger;
  const today = Date.parse("2026-11-21T15:36:00+08:00");
  expect(nextOccurrenceAfter(trigger, today - 16_000)).toBe(today);
  expect(nextOccurrenceAfter(trigger, today + 1)).toBe(today + 86_400_000);
});
it.each([
  ["daily", "05 09 * * *"], ["weekly", "44 17 * * 1,3,0"], ["monthly", "44 17 31 * *"], ["expression", "5 */7 5-20 * * 1-5"],
])("reopens %s without changing the saved rule", (mode, expression) => {
  const trigger = { kind: "cron", expression, timeZone: "America/New_York" } as const;
  const draft = edit(trigger);
  expect(draft.frequency).toBe(mode);
  expect(definitionFromForm({ ...draft, title: "Renamed" }).trigger).toEqual(trigger);
});
it("preserves the exact anchor and fractional-second interval on unrelated edits", () => {
  const trigger = { kind: "interval", anchorAt: 1795304128987, intervalMs: 1501 } as const;
  expect(definitionFromForm(edit(trigger)).trigger).toEqual(trigger);
});
it("rejects empty weekly selections, invalid dates, zones and expressions before submission", () => {
  const draft = edit({ kind: "once", at: Date.now() });
  for (const patch of [
    { frequency: "weekly", weekDays: [] }, { frequency: "daily", timeZone: "Invalid/Zone" },
    { frequency: "expression", cronExpression: "bad" }, { onceAt: "2026-02-31T10:12" },
  ] as const) expect(() => definitionFromForm({ ...draft, ...patch })).toThrow();
});

it("keeps alternate-week dates on the selected local clock across DST and a midweek start", async () => {
  const { latestOccurrenceAtOrBefore } = await import("@wanex/assistant/schedule/occurrence");
  const trigger = { kind: "calendarWeek", everyWeeks: 2, startDate: "2026-10-28",
    weekDays: [1, 4], time: "09:00", timeZone: "America/New_York" } as const;
  expect(definitionFromForm(edit(trigger)).trigger).toEqual(trigger);
  let after = Date.parse("2026-10-01T00:00:00Z");
  expect(latestOccurrenceAtOrBefore(trigger, after)).toBeNull();
  for (const iso of ["2026-10-29T13:00Z", "2026-11-09T14:00Z", "2026-11-12T14:00Z"]) {
    const next = Date.parse(iso);
    expect(nextOccurrenceAfter(trigger, after)).toBe(next);
    expect(latestOccurrenceAtOrBefore(trigger, next - 1)).toBe(after === Date.parse("2026-10-01T00:00:00Z") ? null : after);
    expect(latestOccurrenceAtOrBefore(trigger, next)).toBe(next);
    after = next;
  }
});

it("round-trips monthly last-day (L), new_each_run session policy, optional endDate, and duplicateForm", () => {
  const trigger = { kind: "cron", expression: "0 18 L * *", timeZone: "Asia/Shanghai" } as const;
  const draft = edit(trigger);
  expect(draft.frequency).toBe("monthly");
  expect(draft.monthDay).toBe("last");
  expect(definitionFromForm({ ...draft, sessionMode: "new_each_run", endDate: "2026-03-15" })).toMatchObject({
    trigger,
    sessionPolicy: { kind: "new_each_run" },
    endsAt: expect.any(Number),
  });
  const endsAt = endsAtFromForm({ ...draft, endDate: "2026-03-15" });
  expect(nextOccurrenceAfter(trigger, Date.parse("2026-01-01T00:00:00Z"), endsAt)).toBe(Date.parse("2026-01-31T10:00:00Z"));
  expect(nextOccurrenceAfter(trigger, Date.parse("2026-02-01T00:00:00Z"), endsAt)).toBe(Date.parse("2026-02-28T10:00:00Z"));
  expect(nextOccurrenceAfter(trigger, Date.parse("2026-03-01T00:00:00Z"), endsAt)).toBeNull();

  const copy = duplicateFormFromDefinition({
    kind: "assistant.schedule-definition",
    scheduleId: "schedule_orig",
    revision: 4,
    createdAt: 1,
    updatedAt: 2,
    title: "Month end",
    prompt: "Close books",
    enabled: false,
    trigger,
    sessionPolicy: { kind: "new_each_run" },
    modelPolicy: { kind: "active" },
    overlapPolicy: "skip_if_running",
    misfirePolicy: "skip",
  }, "Month end copy");
  expect(copy.scheduleId).toBeUndefined();
  expect(copy.revision).toBeUndefined();
  expect(copy.enabled).toBe(true);
  expect(copy.title).toBe("Month end copy");
  expect(copy.sessionMode).toBe("new_each_run");
  expect(copy.createIdempotencyKey).toBeTruthy();
});

it("auto-formats and guards 24-hour time inputs", () => {
  expect(normalizeTimeInput("1145", "114")).toBe("11:45");
  expect(normalizeTimeInput("114", "11")).toBe("11:4");
  expect(normalizeTimeInput("11abc", "11")).toBe("11");
  expect(normalizeTimeInput("25", "2")).toBe("2");
  expect(normalizeTimeInput("11:6", "11:")).toBe("11:");
  expect(finalizeTimeInput("9:5")).toBe("09:05");
  expect(finalizeTimeInput("9")).toBe("09:00");
  expect(finalizeTimeInput("23:59")).toBe("23:59");
  expect(finalizeTimeInput("24:00")).toBeUndefined();
});
