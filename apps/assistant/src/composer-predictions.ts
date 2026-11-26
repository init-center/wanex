import { record, requiredString, SurfaceValidationError } from "./surface/input/common.js";

export interface ComposerPredictionRequest {
  readonly sessionId: string;
  readonly operationId: string;
  readonly requestId: string;
}

export interface ComposerPredictionResult {
  readonly kind: "assistant.composer-prediction";
  readonly operationId: string;
  readonly text: string | null;
  /** The suggestion relies on the assistant that supplied the source reply. */
  readonly assistantBound?: true;
  readonly usage?: {
    readonly inputTokens?: number;
    readonly outputTokens?: number;
    readonly reasoningTokens?: number;
    readonly cacheReadTokens?: number;
  };
}

/** Advisory requests bypass the conversation mutation queue. */
export interface ComposerPredictionClient {
  request(input: ComposerPredictionRequest): Promise<ComposerPredictionResult>;
  cancel(input: { readonly requestId: string }): Promise<void>;
}

/** Trusted Host port. Native turn identity is resolved by Assistant, never supplied by UI. */
export interface ComposerPredictionPort {
  request(input: ComposerPredictionRequest & { readonly turnId: string }): Promise<ComposerPredictionResult>;
  cancel(requestId: string): void;
  invalidate(sessionId?: string): void;
  dispose(): void;
}

export function parseComposerPredictionRequest(input: unknown): ComposerPredictionRequest {
  const value = record(input, "composer prediction");
  if (Object.keys(value).length !== 3 || Object.keys(value).some(key => !["sessionId", "operationId", "requestId"].includes(key)))
    throw new SurfaceValidationError("Invalid composer prediction fields");
  const result = { sessionId: requiredString(value, "sessionId"), operationId: requiredString(value, "operationId"), requestId: requiredString(value, "requestId") };
  if (Object.values(result).some(item => item.length > 256)) throw new SurfaceValidationError("Composer prediction identity is too long");
  return result;
}

export function isComposerPredictionResult(value: unknown): value is ComposerPredictionResult {
  if (value === null || typeof value !== "object" || Array.isArray(value) || Object.keys(value).some(key => !["kind", "operationId", "text", "assistantBound", "usage"].includes(key))) return false;
  const result = value as ComposerPredictionResult;
  return result.kind === "assistant.composer-prediction" && typeof result.operationId === "string" && result.operationId.trim().length > 0 && result.operationId.length <= 256 &&
    (result.text === null || (typeof result.text === "string" && result.text.trim().length > 0 && result.text.length <= 240 && [...result.text].length <= 160 && !/[\r\n\u0000-\u001f\u007f]/.test(result.text))) &&
    (result.assistantBound === undefined || (result.assistantBound === true && typeof result.text === "string")) &&
    (result.usage === undefined || (result.usage !== null && typeof result.usage === "object" && !Array.isArray(result.usage) &&
      Object.entries(result.usage).every(([key, count]) => ["inputTokens", "outputTokens", "reasoningTokens", "cacheReadTokens"].includes(key) && Number.isSafeInteger(count) && count >= 0)));
}
