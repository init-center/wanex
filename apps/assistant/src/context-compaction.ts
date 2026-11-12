import { record, requiredString, SurfaceValidationError } from "./surface/input/common.js";

export type ContextCompactionReason =
  | "busy"
  | "unavailable"
  | "no_compactable_turns"
  | "insufficient_savings"
  | "model_limit_unknown"
  | "unsafe_turn_boundary"
  | "summary_input_too_large"
  | "retained_tail_too_large"
  | "source_changed";
export interface ContextCompactionRequest {
  readonly sessionId: string;
}
export type ContextCompactionFailure = "summary_truncated" | "summary_interrupted" | "summary_invalid" | "summary_not_useful" | "recovery_required" | "unavailable";
export interface CancelContextCompactionRequest extends ContextCompactionRequest { readonly operationId: string; }
export interface CompactContextRequest extends ContextCompactionRequest {
  readonly sourceDigest: string;
  readonly requestId: string;
}
export interface ContextCompactionResult {
  readonly kind: "assistant.context-compaction";
  readonly sessionId: string;
  readonly state: "idle" | "queued" | "running" | "succeeded" | "failed" | "cancelled";
  readonly canCompact: boolean;
  readonly failure?: ContextCompactionFailure;
  readonly attempt?: number;
  readonly reason?: ContextCompactionReason;
  readonly sourceDigest?: string;
  readonly operationId?: string;
}
export interface ContextCompactionPort {
  subscribe?(listener: () => void): () => void;
  read(input: ContextCompactionRequest): Promise<ContextCompactionResult>;
  compact(input: CompactContextRequest): Promise<ContextCompactionResult>;
  cancel(input: CancelContextCompactionRequest): Promise<ContextCompactionResult>;
}
export function parseContextCompactionRequest(input: unknown): ContextCompactionRequest {
  const value = record(input, "context compaction");
  if (Object.keys(value).some((key) => key !== "sessionId"))
    throw new SurfaceValidationError("Invalid context compaction fields");
  const sessionId = requiredString(value, "sessionId");
  if (sessionId.length > 256)
    throw new SurfaceValidationError("Invalid context compaction session");
  return { sessionId };
}
export function parseCompactContextRequest(input: unknown): CompactContextRequest {
  const value = record(input, "compact context");
  if (Object.keys(value).some((key) => !["sessionId", "sourceDigest", "requestId"].includes(key)))
    throw new SurfaceValidationError("Invalid compact context fields");
  const base = parseContextCompactionRequest({ sessionId: value.sessionId });
  const requestId = requiredString(value, "requestId"),
    sourceDigest = requiredString(value, "sourceDigest");
  if (requestId.length > 256 || !/^[a-f0-9]{64}$/.test(sourceDigest))
    throw new SurfaceValidationError("Invalid context compaction identity");
  return { ...base, requestId, sourceDigest };
}
export function parseCancelContextCompactionRequest(input: unknown): CancelContextCompactionRequest {
  const value = record(input, "cancel context compaction");
  if (Object.keys(value).some(key => !["sessionId", "operationId"].includes(key))) throw new SurfaceValidationError("Invalid compaction cancellation fields");
  const base = parseContextCompactionRequest({ sessionId: value.sessionId });
  const operationId = requiredString(value, "operationId");
  if (operationId.length > 256) throw new SurfaceValidationError("Invalid compaction operation");
  return { ...base, operationId };
}
export function isContextCompactionResult(input: unknown): input is ContextCompactionResult {
  if (!input || typeof input !== "object" || Array.isArray(input)) return false;
  const value = input as ContextCompactionResult;
  return (
    Object.keys(value).every((key) =>
      [
        "kind",
        "sessionId",
        "state",
        "canCompact", "failure", "attempt",
        "reason",
        "sourceDigest",
        "operationId",
      ].includes(key),
    ) &&
    value.kind === "assistant.context-compaction" &&
    typeof value.sessionId === "string" &&
    value.sessionId.length > 0 &&
    value.sessionId.length <= 256 &&
    ["idle", "queued", "running", "succeeded", "failed", "cancelled"].includes(value.state) &&
    typeof value.canCompact === "boolean" &&
    (value.failure === undefined || ["summary_truncated", "summary_interrupted", "summary_invalid", "summary_not_useful", "recovery_required", "unavailable"].includes(value.failure)) &&
    (value.attempt === undefined || Number.isSafeInteger(value.attempt) && value.attempt >= 0) &&
    (value.sourceDigest === undefined ||
      (typeof value.sourceDigest === "string" && /^[a-f0-9]{64}$/.test(value.sourceDigest))) &&
    (!value.canCompact ||
      (value.sourceDigest !== undefined &&
        value.state !== "queued" &&
        value.state !== "running")) &&
    (value.state === "idle" || value.operationId !== undefined) &&
    (value.operationId === undefined ||
      (typeof value.operationId === "string" &&
        value.operationId.length > 0 &&
        value.operationId.length <= 256)) &&
    (value.reason === undefined ||
      [
        "busy",
        "unavailable",
        "no_compactable_turns",
        "insufficient_savings",
        "model_limit_unknown",
        "unsafe_turn_boundary",
        "summary_input_too_large",
        "retained_tail_too_large",
        "source_changed",
      ].includes(value.reason))
  );
}
