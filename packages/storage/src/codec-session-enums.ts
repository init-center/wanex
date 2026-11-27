import type {
  RuntimeEvent,
  SessionInputRecord,
  SessionMessageRecord,
  SessionRecord,
} from "@wanex/protocol";
import { expectOneOf, isRecord, setOptionalString } from "./codec-common.js";

export function fromRpcScope(value: unknown): RuntimeEvent["scope"] {
  if (!isRecord(value)) return {};
  const scope: Record<string, string> = {};
  setOptionalString(scope, "sessionId", value.session_id, "scope.session_id");
  setOptionalString(scope, "turnId", value.turn_id, "scope.turn_id");
  setOptionalString(scope, "attemptId", value.attempt_id, "scope.attempt_id");
  setOptionalString(scope, "inputId", value.input_id, "scope.input_id");
  setOptionalString(scope, "messageId", value.message_id, "scope.message_id");
  setOptionalString(scope, "resourceId", value.resource_id, "scope.resource_id");
  setOptionalString(scope, "planProposalId", value.plan_proposal_id, "scope.plan_proposal_id");
  setOptionalString(scope, "objectiveId", value.objective_id, "scope.objective_id");
  return scope;
}

export const expectSessionKind = (value: unknown): SessionRecord["kind"] =>
  expectOneOf(value, "session.kind", "session kind", ["chat", "agent"]);

export const expectSessionStatus = (value: unknown): SessionRecord["status"] =>
  expectOneOf(value, "session.status", "session status", ["active", "archived"]);

export const expectInputType = (value: unknown): SessionInputRecord["inputType"] =>
  expectOneOf(value, "input.input_type", "input type", ["user", "system"]);

export const expectSessionInputState = (value: unknown): SessionInputRecord["status"] =>
  expectOneOf(value, "input.status", "input status", [
    "admitted", "control_pending", "promoted", "completed", "failed", "cancelled", "rejected",
  ]);

export const expectMessageRole = (value: unknown): SessionMessageRecord["role"] =>
  expectOneOf(value, "message.role", "message role", ["user", "assistant", "tool", "system"]);

export const expectMessageStatus = (value: unknown): SessionMessageRecord["status"] =>
  expectOneOf(value, "message.status", "message status", ["completed", "failed", "partial"]);
