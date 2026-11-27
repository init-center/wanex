import type {
  SchedulerJobKind,
  SchedulerJobRecord,
  SchedulerJobState,
} from "@wanex/protocol";
import { expectOneOf, expectRecord, optionalNumber, withOptionalFields } from "./codec-common.js";

export function expectRetryPolicy(value: unknown, name: string): SchedulerJobRecord["retryPolicy"] {
  const record = expectRecord(value, name);
  const strategy = expectOneOf(record.strategy, `${name}.strategy`, "retry strategy", [
    "none", "fixed", "exponential",
  ]);
  return withOptionalFields(
    { strategy },
    {
      initialDelayMs: optionalNumber(record.initial_delay_ms, `${name}.initial_delay_ms`),
      maxDelayMs: optionalNumber(record.max_delay_ms, `${name}.max_delay_ms`),
    },
  );
}

export const expectSchedulerJobKind = (value: unknown): SchedulerJobKind =>
  expectOneOf(value, "job.kind", "scheduler job kind", [
    "session.turn", "workspace.task", "team.delivery", "team.delivery.outcome",
    "plugin.action", "channel.delivery", "gateway.delivery", "memory.compaction",
    "resource.cleanup", "budget.grant_expire", "provider.retry", "config.sync", "media.generate",
  ]);

export const expectSchedulerJobState = (value: unknown): SchedulerJobState =>
  expectOneOf(value, "job.state", "scheduler job state", [
    "pending", "ready", "running", "waiting", "succeeded", "retry_scheduled", "failed", "cancelled",
  ]);
