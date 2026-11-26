import { legacyMemoryEvidenceError, memoryWriteImplementation, memoryWriteToolName } from "./assistants/conversation-memory-write.js";
import { MEMORY_READ_IMPLEMENTATION } from "./assistants/memory-read-tool.js";
import {
  LIST_SCHEDULES_IMPLEMENTATION,
  LIST_SCHEDULES_TOOL,
  MANAGE_SCHEDULE_IMPLEMENTATION,
  MANAGE_SCHEDULE_TOOL,
} from "./schedule/tool.js";
import {
  RENDER_UI_CARD_IMPLEMENTATION,
  RENDER_UI_CARD_TOOL,
} from "./ui-cards/tool.js";
import {
  CREATE_HTML_ARTIFACT_IMPLEMENTATION,
  CREATE_HTML_ARTIFACT_TOOL,
} from "./ui-cards/html-artifact-tool.js";
import { isAbsolute } from "node:path";
import type { CoreStore } from "@wanex/storage";
import { TOOL_ACTIVITY_PRESENTATION_LIMITS, type ToolActivityPresentation, type ToolExecutionRecord } from "@wanex/protocol";
import type { ConversationActivityDisplayValue, ConversationActivityMessage, ConversationActivityMessages, ConversationActivityPresentationEntry, ConversationActivityPresentationPort, OperationDetailBlock, OperationDetailBlockMessage } from "@wanex/assistant";
import { projectConversationToolExecutionState } from "@wanex/assistant";
import { digest } from "./workspace/store.js";
import { bounded, capturedSavedMemory, commandPreview } from "./operation-detail-projection.js";
import { readConcurrently } from "./read-model-concurrency.js";
import { readToolExecutionCalls } from "./tool-execution-reads.js";

import { PUBLIC_QUERY_IMPLEMENTATIONS } from "./public-query/tools.js";
import { WORKSPACE_FIND, WORKSPACE_SEARCH, workspaceSearchImplementations } from "./workspace/search.js";
import { WORKSPACE_DOCUMENT, WORKSPACE_DOCUMENT_IMPLEMENTATION } from "./workspace/document.js";

type StaticMessage = Exclude<ConversationActivityMessage, { readonly index: number } | { readonly count: number } | { readonly completed: number } | { readonly duration: number }>;
type SummaryCode = StaticMessage["code"];
const owners: Readonly<Record<string, { readonly name: string; readonly summary: SummaryCode; readonly workspace?: true; readonly detailBody?: true }>> = {
  [PUBLIC_QUERY_IMPLEMENTATIONS.web_fetch]: { name: "web_fetch", summary: "read_webpage" },
  [PUBLIC_QUERY_IMPLEMENTATIONS.weather_forecast]: { name: "weather_forecast", summary: "check_weather" },
  [PUBLIC_QUERY_IMPLEMENTATIONS.web_search]: { name: "web_search", summary: "search_web" },
  "wanex.assistant.workspace.present-files": { name: "workspace_present_files", summary: "present_files", workspace: true },
  "wanex.assistant.workspace.read": { name: "workspace_read_text", summary: "read_file", workspace: true, detailBody: true },
  "wanex.assistant.workspace.read-image": { name: "workspace_read_image", summary: "read_image", workspace: true, detailBody: true },
  "wanex.assistant.workspace.list-directory": { name: "workspace_list_directory", summary: "list_directory", workspace: true, detailBody: true },
  [workspaceSearchImplementations[WORKSPACE_FIND]]: { name: WORKSPACE_FIND, summary: "find_files", workspace: true },
  [workspaceSearchImplementations[WORKSPACE_SEARCH]]: { name: WORKSPACE_SEARCH, summary: "search_file_contents", workspace: true },
  [WORKSPACE_DOCUMENT_IMPLEMENTATION]: { name: WORKSPACE_DOCUMENT, summary: "read_document", workspace: true },
  "wanex.assistant.workspace.folders": { name: "workspace_list_folders", summary: "list_folders", workspace: true, detailBody: true },
  "wanex.assistant.workspace.propose-changes": { name: "workspace_propose_changes", summary: "review_changes", workspace: true },
  "wanex.assistant.workspace.apply-changeset": { name: "workspace_apply_changeset", summary: "apply_changes", workspace: true, detailBody: true },
  "wanex.assistant.workspace.prepare-isolated-changes": { name: "workspace_prepare_isolated_changes", summary: "prepare_changes", workspace: true, detailBody: true },
  "wanex.assistant.workspace.stop-preview": { name: "workspace_stop_preview", summary: "stop_preview", workspace: true },
  "wanex.assistant.workspace.undo-changeset": { name: "workspace_undo_changeset", summary: "undo_changes", workspace: true },
  "wanex.assistant.workspace.reapply-changeset": { name: "workspace_reapply_changeset", summary: "reapply_changes", workspace: true },
  "wanex.assistant.workspace.review-changeset": { name: "workspace_review_changeset", summary: "review_changes", workspace: true },
  "wanex.assistant.workspace.retained-operations": { name: "workspace_review_retained_operations", summary: "review_previous_operations", workspace: true },
  "wanex.assistant.workspace.skill": { name: "workspace_activate_skill", summary: "activate_skill", workspace: true },
  "wanex.assistant.workspace.access": { name: "workspace_request_access", summary: "request_access", workspace: true },
  "wanex.workspace.tool.read-text": { name: "workspace_read_text", summary: "read_file", workspace: true },
  "wanex.workspace.tool.apply-changeset": { name: "workspace_apply_changeset", summary: "apply_changes", workspace: true, detailBody: true },
  "wanex.workspace.tool.exec": { name: "workspace_exec", summary: "run_command", workspace: true, detailBody: true },
  "wanex.app.image-analyze": { name: "image_analyze", summary: "analyze_image", detailBody: true },
  "wanex.app.image-generate": { name: "image_generate", summary: "generate_image", detailBody: true },
  "wanex.app.tool.capability-request": { name: "capability_request", summary: "check_capability" },
  [MEMORY_READ_IMPLEMENTATION]: { name: "read_memory", summary: "read_memory" },
  [LIST_SCHEDULES_IMPLEMENTATION]: { name: LIST_SCHEDULES_TOOL, summary: "list_schedules" },
  [MANAGE_SCHEDULE_IMPLEMENTATION]: { name: MANAGE_SCHEDULE_TOOL, summary: "manage_schedule" },
  [RENDER_UI_CARD_IMPLEMENTATION]: { name: RENDER_UI_CARD_TOOL, summary: "render_ui_card" },
  [CREATE_HTML_ARTIFACT_IMPLEMENTATION]: { name: CREATE_HTML_ARTIFACT_TOOL, summary: "create_html_artifact" },
  [memoryWriteImplementation]: { name: memoryWriteToolName, summary: "update_memory" },
  "wanex.assistant.user-memory-proposal": {name: "propose_user_memory", summary: "propose_memory"},
  "wanex.assistant.memory-proposal": {name: "team_propose_memory", summary: "propose_memory"},
  "wanex.assistant.team-history": {name: "team_read_history", summary: "read_group_history"},
  "wanex.team.tool.delegate": { name: "team_delegate", summary: "delegate_work" },
};

/** Display-only data is reconstructed from captured, verified first-party results. */
export function createOperationPresentationPort(options: {
  readonly storage: CoreStore;
  readonly assertWorkspaceRead?: (execution: ToolExecutionRecord) => Promise<void>;
  readonly assertWorkspaceReads?: (executions: readonly ToolExecutionRecord[]) => Promise<ReadonlySet<string>>;
}): ConversationActivityPresentationPort {
  return {
    async listPresentations(request) {
      const entries: ConversationActivityPresentationEntry[] = [];
      if (!identity(request.sessionId) || request.tools.length > 64) return entries;
      const seen = new Set<string>();
      const turns = new Map<string, ReturnType<CoreStore["getSessionTurn"]>>();
      const candidates: { tool: typeof request.tools[number]; ref: NonNullable<ReturnType<typeof decode>>; execution: ToolExecutionRecord; fingerprint: string; owner: typeof owners[string] }[] = [];
      const tools = [];
      for (const tool of request.tools) {
        if (tool.detailRef === undefined || seen.has(tool.detailRef)) continue;
        seen.add(tool.detailRef);
        try {
          const ref = decode(tool.detailRef);
          if (ref !== undefined && ref.sessionId === request.sessionId && ref.toolName === tool.name) tools.push({ tool, ref });
        } catch { /* Malformed display references never reach storage. */ }
      }
      const executions = await readToolExecutionCalls(options.storage, tools.map(item => item.ref));
      const captured = await readConcurrently(tools.map((item, index) => ({ ...item, execution: executions[index] ?? null })), async ({ tool, ref, execution }) => {
        try {
          if (execution === null) {
            let pendingTurn = turns.get(ref.turnId);
            if (pendingTurn === undefined) { pendingTurn = options.storage.getSessionTurn(ref.turnId); turns.set(ref.turnId, pendingTurn); }
            const turn = await pendingTurn;
            if (turn === null || turn.sessionId !== request.sessionId || projectConversationToolExecutionState(undefined, turn.state) !== tool.state) return;
            // Before execution exists, only the frozen tool owner can supply a label.
            // This never supplies a detail body, input, target, or authority evidence.
            const snapshot = object(turn.executionBinding?.toolSnapshot);
            const descriptors = Array.isArray(snapshot.tools) ? snapshot.tools : [];
            const matches = descriptors.filter(value => object(object(value).descriptor).name === tool.name);
            if (matches.length !== 1) return;
            const implementation = object(object(matches[0]).runtimeBinding).implementationId;
            const owner = typeof implementation === "string" ? owners[implementation] : undefined;
            if (owner?.name === tool.name) entries.push({ detailRef: tool.detailRef!, presentation: { summary: simple(owner.summary), details: [] } });
            return;
          }
          if (!matches(execution, ref)) return;
          const fingerprint = digest(execution);
          let pendingTurn = turns.get(execution.turnId);
          if (pendingTurn === undefined) { pendingTurn = options.storage.getSessionTurn(execution.turnId); turns.set(execution.turnId, pendingTurn); }
          const turn = await pendingTurn;
          if (turn === null || turn.sessionId !== request.sessionId || projectConversationToolExecutionState(execution.state, turn.state) !== tool.state) return;
          const implementation = object(object(execution.descriptor).runtimeBinding).implementationId;
          const owner = typeof implementation === "string" ? owners[implementation] : undefined;
          if (owner === undefined || owner.name !== execution.toolName) return;
          if (tool.presentation !== undefined && digest(tool.presentation) !== digest(capturedPresentation(execution))) return;
          return { tool, ref, execution, fingerprint, owner };
        } catch {
          // Display enrichment is optional. Never expose native errors or retry a tool.
        }
      });
      for (const candidate of captured) if (candidate !== undefined) candidates.push(candidate);
      const check = async (items: typeof candidates): Promise<ReadonlySet<string>> => {
        const workspace = items.filter(item => item.owner.workspace).map(item => item.execution);
        const allowed = new Set(items.filter(item => !item.owner.workspace).map(item => item.execution.id));
        if (options.assertWorkspaceReads !== undefined) {
          try { for (const id of await options.assertWorkspaceReads(workspace)) allowed.add(id); } catch {}
        } else if (options.assertWorkspaceRead !== undefined) {
          for (const execution of workspace) try { await options.assertWorkspaceRead(execution); allowed.add(execution.id); } catch {}
        }
        return allowed;
      };
      const readableBefore = await check(candidates);
      const currentCandidates: (typeof candidates[number] & { readonly current: ToolExecutionRecord })[] = [];
      const currentTurns = new Map<string, ReturnType<CoreStore["getSessionTurn"]>>();
      const currentExecutions = await readToolExecutionCalls(options.storage, candidates.map(item => item.ref));
      const checked = await readConcurrently(candidates.map((item, index) => ({ item, current: currentExecutions[index] ?? null })), async ({ item, current }) => {
        try {
          if (current === null || !matches(current, item.ref) || digest(current) !== item.fingerprint) return;
          if (["approved", "approval_required", "waiting", "retry_ready"].includes(current.state)) {
            let pendingTurn = currentTurns.get(current.turnId);
            if (pendingTurn === undefined) { pendingTurn = options.storage.getSessionTurn(current.turnId); currentTurns.set(current.turnId, pendingTurn); }
            const turn = await pendingTurn;
            if (turn === null || turn.sessionId !== request.sessionId || projectConversationToolExecutionState(current.state, turn.state) !== item.tool.state) return;
          }
          return { ...item, current };
        } catch {}
      });
      for (const candidate of checked) if (candidate !== undefined) currentCandidates.push(candidate);
      // Each pass owns a fresh authorization scope, fenced around captured evidence.
      const readableAfter = await check(currentCandidates.filter(item => readableBefore.has(item.execution.id)));
      for (const { tool, execution, owner, fingerprint, current } of currentCandidates) {
        if (digest(execution) !== fingerprint || digest(current) !== fingerprint) continue;
        const readable = readableBefore.has(execution.id) && readableAfter.has(execution.id);
        const presentation = readable ? project(execution, owner.summary, owner.detailBody === true)
          : { summary: simple(owner.summary), details: [], ...(owner.detailBody ? { detailBody: "operation" as const } : {}) };
        const review = readable ? reviewMessages(execution, owner.summary) : undefined;
        entries.push({ detailRef: tool.detailRef!, presentation, ...(review === undefined ? {} : { review }) });
      }
      return entries;
    },
  };
}

/** Block labels are created by the trusted detail projection, not tool-authored text. */
export function projectOperationDetailMessages(blocks: readonly OperationDetailBlock[], implementation: string, input: unknown): readonly OperationDetailBlockMessage[] {
  return blocks.flatMap((block, blockIndex): OperationDetailBlockMessage[] => {
    if (block.type === "text" && implementation === "wanex.assistant.workspace.read") return [{ blockIndex, code: "returned_file_content" }];
    if (block.type === "list" && implementation === "wanex.assistant.workspace.list-directory") return [{ blockIndex, code: "directory_entries" }];
    if (block.type === "image") return [{ blockIndex, code: "operation_image" }];
    const cwd = object(input).cwd;
    if (block.type === "command" && implementation === "wanex.workspace.tool.exec" && !(typeof cwd === "string" && !/^([/\\]|[A-Za-z]:)/.test(cwd))) return [{ blockIndex, code: "workspace_directory" }];
    return [];
  });
}

function reviewMessages(execution: ToolExecutionRecord, title: SummaryCode): ConversationActivityPresentationEntry["review"] {
  if (execution.state === "recovery_required") return { executionId: execution.id, kind: "recovery", revision: execution.recoveryRevision, title: simple(title) };
  if (execution.state !== "approval_required") return undefined;
  const permission = object(execution.permission), input = object(execution.input);
  let presentation: ConversationActivityMessages | undefined;
  if (title === "request_access" && permission.reason === "workspace_access_requires_user_approval" && (input.scope === "turn" || input.scope === "session" || input.scope === undefined)) {
    const scope = input.scope === "session" ? "session" : "turn";
    const details: ConversationActivityMessages["details"][number][] = [];
    const raw = object(permission.presentation).details;
    const directory = safeText(Array.isArray(raw) ? object(raw[0]).value : undefined);
    if (directory !== undefined) details.push({ label: message(simple("directory")), value: { type: "text", text: directory } });
    const admittedEffects = Array.isArray(raw) && typeof object(raw[1]).value === "string"
      ? String(object(raw[1]).value).split(", ") : input.effects;
    if (Array.isArray(admittedEffects)) for (const effect of admittedEffects.slice(0, 4)) {
      const known = (["read", "write", "create", "remove"] as const).find(value => value === effect);
      if (known !== undefined) details.push({ label: message(simple("effects")), value: message(simple(known)) });
    }
    const reason = safeText(input.reason);
    if (reason !== undefined) details.push({ label: message(simple("reason")), value: { type: "text", text: reason } });
    else if (input.reason === undefined) details.push({ label: message(simple("reason")), value: message(simple("directory_access_requested")) });
    details.push({ label: message(simple("scope")), value: message(simple(scope)) });
    presentation = { summary: simple(scope === "turn" ? "allow_access_turn" : "allow_access_session"), details };
  }
  return { executionId: execution.id, kind: "approval", revision: execution.approvalRevision, title: simple(title), ...(presentation === undefined ? {} : { presentation }) };
}

function memoryFailureReason(error: unknown): SummaryCode | undefined {
  switch (error) {
    case legacyMemoryEvidenceError:
      return "memory_source_mismatch";
    case "Memory source is outside this conversation":
    case "Only submitted user messages can authorize memory":
    case "A written user message is required to authorize memory":
    case "Group memory source changed":
    case "Group memory evidence changed":
      return "memory_source_unavailable";
    case "Memory changed; look it up again":
    case "Personal memory changed":
    case "Memory or its settings changed before saving":
      return "memory_changed";
    default:
      return undefined;
  }
}

function weatherTarget(city: string, inputDate: unknown, data: Record<string, unknown>): string {
  const isDate = (value: unknown): value is string => typeof value === "string" && /^\d{4}-\d{2}-\d{2}$/u.test(value);
  const dates = Array.isArray(data.days) ? data.days.slice(0, 7).map(day => object(day).date).filter(isDate) : [];
  const first = dates[0];
  let period = isDate(data.date) ? data.date : isDate(inputDate) ? inputDate : "";
  if (first) {
    const consecutive = dates.every((date, index) => Date.parse(date) - Date.parse(first) === index * 86400000);
    period = dates.length > 1 && consecutive ? first + " – " + dates.at(-1) : dates.join(", ");
  }
  return [bounded(city, 80), period].filter(Boolean).join(" · ");
}

function project(execution: ToolExecutionRecord, summaryCode: SummaryCode, detailBody = false): ConversationActivityMessages {
  const input = object(execution.input);
  const content = execution.content?.find(part => part.type === "json");
  const data = object(content?.type === "json" ? content.value : undefined);
  let summary: ConversationActivityMessage = simple(summaryCode);
  const details: { label: ConversationActivityDisplayValue; value: ConversationActivityDisplayValue }[] = [];
  const result = (): ConversationActivityMessages => ({
    summary,
    details: details.slice(0, 16),
    ...(summaryCode === "run_command" && typeof input.program === "string" ? { targets: [bounded(commandPreview(input.program, Array.isArray(input.args) ? input.args.filter((arg): arg is string => typeof arg === "string") : []), 1000)] }
      : summaryCode === "check_weather" && typeof input.city === "string" ? { targets: [weatherTarget(input.city, input.date, data)] }
      : summaryCode === "present_files" && Array.isArray(input.files) ? { targets: input.files.slice(0, 8).map(item => safeTarget(object(item).path)).filter((path): path is string => path !== undefined) }
      : summaryCode === "apply_changes" && Array.isArray(input.changes) ? { targets: input.changes.slice(0, 32).map(item => safeTarget(object(item).path)).filter((path): path is string => path !== undefined) } : {}),
    ...(detailBody ? { detailBody: "operation" as const } : {}),
  });
  const detail = (label: ConversationActivityMessage, value: ConversationActivityDisplayValue) => { details.push({ label: message(label), value }); };
  const numeric = (label: ConversationActivityMessage, value: unknown) => { if (count(value)) detail(label, { type: "number", value }); };
  if (summaryCode === "update_memory") {
    if (execution.state === "succeeded") {
      switch (data.state) {
        case "saved":
          summary = simple("memory_saved");
          return capturedSavedMemory(execution) === undefined ? result() : { ...result(), detailBody: "operation" };
        case "candidate": summary = simple("memory_pending"); break;
        case "forgotten": summary = simple("memory_forgotten"); break;
        case "skipped": summary = simple("memory_skipped"); break;
      }
    } else if (execution.state === "failed") {
      const reason = memoryFailureReason(object(execution.error).message);
      if (reason) detail(simple("reason"), message(simple(reason)));
    }
    return result();
  }
  if (summaryCode === "request_access" && execution.state === "succeeded") {
    summary = simple(data.authorization === "automatic_full_access" ? "access_granted_automatically" : "access_granted")
  } else if (summaryCode === "analyze_image" || summaryCode === "generate_image") {
    detail(simple("capability"), message(simple(summaryCode === "analyze_image" ? "image_understanding" : "image_generation")));
    if (Array.isArray(input.images)) numeric(simple(summaryCode === "analyze_image" ? "images" : "reference_images"), input.images.length);
  } else if (summaryCode === "check_capability") {
    if (execution.activity?.result !== undefined) summary = simple(execution.state === "succeeded" ? "capability_checked" : "capability_setup");
    const operation = input.operation;
    const known = ["conversation", "image.generate", "image.analyze", "video.generate", "audio.generate", "audio.transcribe"] as const;
    const code = ["conversation", "image_generation", "image_understanding", "video_generation", "audio_generation", "audio_transcription"] as const;
    const index = known.findIndex(value => value === operation);
    if (index >= 0) detail(simple("capability"), message(simple(code[index]!)));
  } else if (summaryCode !== "delegate_work") {
    if (["succeeded", "failed", "cancelled", "denied", "recovery_required"].includes(execution.state)) {
      detail(simple("outcome"), message(simple(execution.state === "succeeded" ? "completed" : execution.state === "recovery_required" ? "needs_recovery" : execution.state === "cancelled" ? "stopped" : execution.state === "denied" ? "denied" : "failed")));
    }
    if (summaryCode === "run_command") {
      if (typeof data.exitCode === "number" && Number.isSafeInteger(data.exitCode)) detail(simple("exit_code"), { type: "number", value: data.exitCode });
      if (count(data.durationMs)) detail(simple("duration"), message({ code: "duration_ms", duration: data.durationMs }));
      return result();
    }
    if (execution.state !== "succeeded") return result();
    if (summaryCode === "read_image") {
      if (typeof data.mediaType === "string" && /^image\/(?:png|jpeg|gif|webp)$/u.test(data.mediaType)) detail(simple("format"), { type: "text", text: data.mediaType });
      numeric(simple("image_bytes"), data.sizeBytes);
    } else if (summaryCode === "read_file") {
      numeric(simple("file_bytes"), data.totalBytes);
      numeric(simple("returned_bytes"), data.retainedBytes);
      if (data.truncated === true) detail(simple("output"), message(simple("truncated")));
    } else if (summaryCode === "list_directory" || summaryCode === "list_folders") {
      const entries = summaryCode === "list_directory" ? data.entries : data.folders;
      if (Array.isArray(entries)) {
        detail(simple("entries"), data.truncated === true ? message({ code: "entries_truncated", count: entries.length }) : { type: "number", value: entries.length });
        for (const [index, value] of entries.slice(0, 12).entries()) {
          const entry = object(value), name = safeText(entry.name);
          if (name !== undefined) detail({ code: entry.kind === "directory" ? "directory_index" : "entry_index", index: index + 1 }, { type: "text", text: name });
        }
        if (entries.length > 12) detail(simple("preview"), message({ code: "more_entries", count: entries.length - 12 }));
      }
    } else if (summaryCode === "apply_changes" && Array.isArray(data.roots)) {
      let completed = 0, unchanged = 0, omitted = 0;
      // Roots and file rows are previews, not a generic projection of tool JSON.
      for (const [index, value] of data.roots.slice(0, 64).entries()) {
        const root = object(value), parts = root.content;
        const json = Array.isArray(parts) ? parts.find(part => object(part).type === "json") : undefined;
        const receipt = object(object(json).value);
        const matches = root.outcome === "succeeded" && receipt.status === "already_applied";
        const applied = root.outcome === "succeeded" && (receipt.status === "applied" || matches);
        if (applied) completed++;
        if (matches) unchanged++;
        const files = Array.isArray(receipt.files) ? receipt.files : [];
        for (const file of files.slice(0, 64)) {
          if (details.length >= 15) { omitted++; continue; }
          const entry = object(file), path = safeTarget(entry.path);
          const kind = ["create", "update", "delete"] as const;
          const known = kind.find(value => value === entry.kind);
          if (path !== undefined && (!applied || known !== undefined)) details.push({ label: { type: "text", text: path }, value: message(simple(matches ? "already_matches" : applied && known !== undefined ? known : "not_applied")) });
          else omitted++;
        }
        omitted += Math.max(0, files.length - 64);
        if (!applied) {
          if (details.length < 15) detail({ code: "root_index", index: index + 1 }, message(simple(root.outcome === "ambiguous" ? "needs_recovery" : receipt.status === "conflicted" ? "baseline_conflict" : "not_applied")));
          else omitted++;
        }
      }
      const total = data.roots.length;
      // Do not claim aggregate completion when the bounded preview omitted roots.
      if (total <= 64) {
        details[0] = { label: message(simple("outcome")), value: unchanged === 0 ? message({ code: "roots_applied", completed, total }) : message(simple(completed === total ? "completed" : "not_completed")) };
        summary = simple(total > 0 && unchanged === total ? "already_matches" : total > 0 && completed === total ? "applied_changes" : "changes_need_review");
      }
      omitted += Math.max(0, total - 64);
      if (omitted > 0) detail(simple("preview"), message({ code: "more_results", count: omitted }));
    } else if (summaryCode === "undo_changes" || summaryCode === "reapply_changes") {
      const receipt = object(data.receipt);
      if (receipt.status === "conflicted") {
        summary = simple("changes_need_review");
        details[0] = { label: message(simple("outcome")), value: message(simple("baseline_conflict")) };
      } else if (receipt.status === "applied") details[0] = { label: message(simple("outcome")), value: message(simple(summaryCode === "undo_changes" ? "undone" : "reapplied")) };
    }
  }
  return result();
}

function simple(code: SummaryCode): StaticMessage { return { code }; }
function message(value: ConversationActivityMessage): ConversationActivityDisplayValue { return { type: "message", message: value }; }
function object(value: unknown): Record<string, unknown> { return value !== null && typeof value === "object" && !Array.isArray(value) ? value as Record<string, unknown> : {}; }
function count(value: unknown): value is number { return typeof value === "number" && Number.isSafeInteger(value) && value >= 0; }
function safeText(value: unknown): string | undefined {
  if (typeof value !== "string") return undefined;
  const text = value.replace(/\p{Cc}/gu, " ").trim();
  return text.length === 0 ? undefined : Array.from(text).slice(0, 200).join("");
}
function safeTarget(value: unknown): string | undefined {
  if (typeof value !== "string") return undefined;
  const path = value.replaceAll("\\", "/");
  return safeText(isAbsolute(path) || /^[a-z]:\//iu.test(path) ? path.split("/").filter(Boolean).at(-1) : path);
}
function identity(value: unknown): value is string { return typeof value === "string" && value.length > 0 && value.length <= 512 && !/\p{Cc}/u.test(value); }
type Reference = Pick<ToolExecutionRecord, "sessionId" | "turnId" | "sourceMessageId" | "toolCallId" | "toolName">;
function decode(value: string): Reference | undefined {
  if (value.length > 4096) return undefined;
  const bytes = Buffer.from(value, "base64url");
  if (bytes.toString("base64url") !== value) return undefined;
  const ref = object(JSON.parse(bytes.toString("utf8")));
  const keys = ["sessionId", "turnId", "sourceMessageId", "toolCallId", "toolName"] as const;
  return Object.keys(ref).length === keys.length && keys.every(key => identity(ref[key])) ? ref as unknown as Reference : undefined;
}
function matches(value: ToolExecutionRecord, ref: Reference): boolean { return value.sessionId === ref.sessionId && value.turnId === ref.turnId && value.sourceMessageId === ref.sourceMessageId && value.toolCallId === ref.toolCallId && value.toolName === ref.toolName; }
function capturedPresentation(execution: ToolExecutionRecord): ToolActivityPresentation | undefined {
  const activity = execution.activity;
  if (activity === undefined) return undefined;
  const current = activity.result ?? activity.call;
  const result = activity.result?.details ?? [];
  const labels = new Set(result.map(detail => detail.label));
  const retained = result.slice(0, TOOL_ACTIVITY_PRESENTATION_LIMITS.details);
  const details = activity.result === undefined ? activity.call.details ?? [] : [...(activity.call.details ?? []).filter(detail => !labels.has(detail.label)).slice(0, TOOL_ACTIVITY_PRESENTATION_LIMITS.details - retained.length), ...retained];
  const action = current.action ?? activity.call.action, targets = current.targets ?? activity.call.targets;
  return { summary: current.summary, ...(action === undefined ? {} : { action }), ...(targets === undefined ? {} : { targets }), ...(details.length === 0 ? {} : { details }) };
}
