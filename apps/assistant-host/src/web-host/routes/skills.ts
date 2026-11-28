import type { IncomingMessage, ServerResponse } from "node:http";
import type { SkillLibraryPort } from "@wanex/assistant/skills";
import { readJsonBody } from "../request-body.js";
import { sendJson } from "../response.js";
import { WebHostHttpError } from "../http-error.js";

export async function handleSkillSettings(input: { readonly library?: SkillLibraryPort; readonly request: IncomingMessage; readonly response: ServerResponse }): Promise<void> {
  if (!input.library) throw new WebHostHttpError(404, "not_found", "Skill settings are unavailable");
  const raw = await readJsonBody(input.request, 3 * 1024 * 1024);
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
    throw new WebHostHttpError(400, "invalid_skill_request", "Invalid command");
  }
  const { operation, request, ...extra } = raw as Record<string, unknown>;
  if (Object.keys(extra).length || !request || typeof request !== "object" || Array.isArray(request)) {
    throw new WebHostHttpError(400, "invalid_skill_request", "Invalid command");
  }
  const row = request as Record<string, unknown>;
  const allowed: Record<string, readonly string[]> = { composer: ["assistantId", "sessionId"], list: ["folderId"], detail: ["id", "folderId"], preview: ["files"], import: ["token", "expectedRevision"], setEnabled: ["id", "folderId", "enabled", "expectedRevision"], remove: ["id", "folderId", "expectedRevision"] };
  if (typeof operation !== "string" || !Object.hasOwn(allowed, operation) || Object.keys(row).some(key => !allowed[operation]!.includes(key))) {
    throw new WebHostHttpError(400, "invalid_skill_request", "Invalid command");
  }
  if (operation === "composer" && (row.assistantId !== null && (typeof row.assistantId !== "string" || !/^asst_[a-zA-Z0-9_-]{1,100}$/u.test(row.assistantId)) ||
    row.sessionId !== undefined && (typeof row.sessionId !== "string" || !/^[a-zA-Z0-9_-]{1,128}$/u.test(row.sessionId)))) {
    throw new WebHostHttpError(400, "invalid_skill_request", "Invalid composer scope");
  }
  for (const key of ["id", "folderId", "token"]) if (row[key] !== undefined && (typeof row[key] !== "string" || (row[key] as string).length > 128 || !/^[a-zA-Z0-9_-]+$/u.test(row[key] as string))) {
    throw new WebHostHttpError(400, "invalid_skill_request", "Invalid identity");
  }
  if (["detail", "remove", "setEnabled"].includes(operation) && !row.id) {
    throw new WebHostHttpError(400, "invalid_skill_request", "Missing identity");
  }
  if (operation === "import" && !row.token) {
    throw new WebHostHttpError(400, "invalid_skill_request", "Missing import preview");
  }
  if (["import", "remove", "setEnabled"].includes(operation) && !(operation === "import" && row.expectedRevision === null) && (!Number.isSafeInteger(row.expectedRevision) || (row.expectedRevision as number) < 1)) {
    throw new WebHostHttpError(400, "invalid_skill_request", "Invalid revision");
  }
  if (operation === "setEnabled" && typeof row.enabled !== "boolean") {
    throw new WebHostHttpError(400, "invalid_skill_request", "Invalid enabled value");
  }
  try {
    // Each public method performs package, scope, CAS and filesystem validation as well.
    const result = await (input.library[operation as keyof SkillLibraryPort] as (request: unknown) => Promise<unknown>)(request);
    sendJson(input.response, 200, { ok: true, result });
  } catch (error) {
    if (error instanceof WebHostHttpError) throw error;
    throw new WebHostHttpError(400, "skill_settings_failed", "Skill operation could not be completed; check the folder and refresh before retrying");
  }
}
