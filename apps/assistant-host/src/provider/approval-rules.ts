import { createHash } from "node:crypto";
import type { ConversationApprovalRememberRule } from "@wanex/assistant";
import type { JsonValue } from "@wanex/protocol";
import type { ToolPermissionPolicy, ToolPermissionRequest } from "@wanex/runtime/tools";
import type { CoreStore } from "@wanex/storage";

const MAX_RULES_PER_SESSION = 64;

const UNSAFE_PREFIX_PROGRAMS = new Set([
  "sh",
  "bash",
  "zsh",
  "fish",
  "dash",
  "ash",
  "csh",
  "tcsh",
  "ksh",
  "cmd",
  "cmd.exe",
  "powershell",
  "powershell.exe",
  "pwsh",
  "osascript",
  "env",
  "xargs",
  "sudo",
  "su",
  "doas",
  "eval",
]);

const SUBCOMMAND_REQUIRED_INTERPRETERS = new Set([
  "node",
  "python",
  "python3",
  "ruby",
  "perl",
  "php",
  "bun",
  "deno",
  "npx",
  "pnpx",
]);

const UNSAFE_EVAL_FLAGS = new Set(["-c", "-e", "--eval", "/c", "/C", "-Command", "-EncodedCommand"]);

export type SessionApprovalRule =
  | {
      readonly id: string;
      readonly kind: "tool";
      readonly toolName: string;
      readonly createdAt: number;
    }
  | {
      readonly id: string;
      readonly kind: "command_prefix";
      readonly program: string;
      readonly argsPrefix: readonly string[];
      readonly createdAt: number;
    };

export function sessionApprovalRulesKey(sessionId: string): string {
  const hash = createHash("sha256").update(sessionId).digest("hex");
  return `assistant.session.approval-rules.${hash}`;
}

export function deriveCommandPrefixRule(input: unknown): {
  readonly program: string;
  readonly argsPrefix: readonly string[];
} | undefined {
  if (input === null || typeof input !== "object" || Array.isArray(input)) return undefined;
  const record = input as Record<string, unknown>;
  if (typeof record.program !== "string") return undefined;
  const program = record.program.trim();
  if (!/^[a-zA-Z0-9._+-]{1,64}$/u.test(program)) return undefined;
  const normalized = program.toLowerCase();
  if (UNSAFE_PREFIX_PROGRAMS.has(normalized)) return undefined;
  const args = Array.isArray(record.args) ? record.args : [];
  if (!args.every((item): item is string => typeof item === "string")) return undefined;
  if (args.some((arg) => UNSAFE_EVAL_FLAGS.has(arg))) return undefined;

  const first = args[0];
  if (
    typeof first === "string" &&
    /^[a-zA-Z0-9][a-zA-Z0-9:_-]{0,47}$/u.test(first) &&
    !UNSAFE_PREFIX_PROGRAMS.has(first.toLowerCase())
  ) {
    return { program, argsPrefix: [first] };
  }
  if (SUBCOMMAND_REQUIRED_INTERPRETERS.has(normalized)) return undefined;
  return { program, argsPrefix: [] };
}

export function matchSessionApprovalRule(
  rules: readonly SessionApprovalRule[],
  request: Pick<ToolPermissionRequest, "descriptor" | "call">,
): SessionApprovalRule | undefined {
  const toolName = request.descriptor.name;
  if (toolName === "workspace_request_access") return undefined;
  for (const rule of rules) {
    if (rule.kind === "tool" && rule.toolName === toolName) {
      return rule;
    }
    if (rule.kind === "command_prefix" && toolName === "workspace_exec") {
      const input = request.call.input;
      if (input === null || typeof input !== "object" || Array.isArray(input)) continue;
      const record = input as Record<string, unknown>;
      if (record.program !== rule.program) continue;
      const args = Array.isArray(record.args) ? record.args : [];
      if (!args.every((item): item is string => typeof item === "string")) continue;
      if (args.some((arg) => UNSAFE_EVAL_FLAGS.has(arg))) continue;
      if (
        args.length >= rule.argsPrefix.length &&
        rule.argsPrefix.every((prefixArg, index) => args[index] === prefixArg)
      ) {
        return rule;
      }
    }
  }
  return undefined;
}

export async function readSessionApprovalRules(
  storage: CoreStore,
  sessionId: string,
): Promise<readonly SessionApprovalRule[]> {
  const entry = await storage.getConfigEntry(sessionApprovalRulesKey(sessionId));
  if (entry === null || !Array.isArray(entry.value)) return [];
  const rules: SessionApprovalRule[] = [];
  for (const item of entry.value) {
    const parsed = parseStoredRule(item);
    if (parsed !== undefined) rules.push(parsed);
  }
  return rules;
}

export async function recordSessionApprovalRule(
  storage: CoreStore,
  request: {
    readonly sessionId: string;
    readonly executionId: string;
    readonly expectedApprovalRevision: number;
    readonly rule: ConversationApprovalRememberRule;
    readonly now?: () => number;
  },
): Promise<SessionApprovalRule> {
  const execution = await storage.getToolExecution(request.executionId);
  if (
    execution === null ||
    execution.sessionId !== request.sessionId ||
    execution.state !== "approval_required" ||
    execution.approvalRevision !== request.expectedApprovalRevision
  ) {
    throw new Error("Approval is no longer current");
  }
  if (execution.toolName === "workspace_request_access") {
    throw new Error("Directory access uses workspaceScope rather than session approval rules");
  }

  const now = (request.now ?? Date.now)();
  let candidate: SessionApprovalRule;
  if (request.rule === "session_command_prefix") {
    if (execution.toolName !== "workspace_exec") {
      throw new Error("Command-prefix approval rules apply only to workspace commands");
    }
    const prefix = deriveCommandPrefixRule(execution.input);
    if (prefix === undefined) {
      throw new Error("This command cannot safely form a session prefix rule");
    }
    const id = ruleId(["command_prefix", prefix.program, ...prefix.argsPrefix]);
    candidate = {
      id,
      kind: "command_prefix",
      program: prefix.program,
      argsPrefix: prefix.argsPrefix,
      createdAt: now,
    };
  } else {
    const id = ruleId(["tool", execution.toolName]);
    candidate = {
      id,
      kind: "tool",
      toolName: execution.toolName,
      createdAt: now,
    };
  }

  const key = sessionApprovalRulesKey(request.sessionId);
  for (let attempt = 0; attempt < 3; attempt += 1) {
    const existing = await storage.getConfigEntry(key);
    const current =
      existing !== null && Array.isArray(existing.value)
        ? existing.value.map(parseStoredRule).filter((item): item is SessionApprovalRule => item !== undefined)
        : [];
    const duplicate = current.find((item) => item.id === candidate.id);
    if (duplicate !== undefined) return duplicate;
    const next = [...current.slice(-(MAX_RULES_PER_SESSION - 1)), candidate];
    const applied = await storage.compareAndApplyConfigMutations({
      conditions: [{ key, expectedRevision: existing?.revision ?? null }],
      puts: [{ key, value: next as unknown as JsonValue }],
      deletes: [],
    });
    if (applied.kind === "applied") return candidate;
  }
  throw new Error("Session approval rule update conflicted");
}

export async function clearSessionApprovalRules(
  storage: CoreStore,
  sessionId: string,
): Promise<void> {
  const key = sessionApprovalRulesKey(sessionId);
  const existing = await storage.getConfigEntry(key);
  if (existing === null) return;
  await storage.compareAndApplyConfigMutations({
    conditions: [{ key, expectedRevision: existing.revision }],
    puts: [],
    deletes: [key],
  });
}

/**
 * Evaluates durable per-session approval rules ONLY when the underlying policy
 * asks for user approval. Never overrides deny decisions, read_only ceilings,
 * or directory access grants.
 */
export function sessionApprovalPolicy(
  base: ToolPermissionPolicy,
  storage: CoreStore,
): ToolPermissionPolicy {
  return {
    snapshot: () => base.snapshot(),
    async authorize(request) {
      const decision = await base.authorize(request);
      if (decision.status !== "approval_required") return decision;
      if (request.descriptor.name === "workspace_request_access") return decision;
      const rules = await readSessionApprovalRules(storage, request.sessionId);
      const matched = matchSessionApprovalRule(rules, request);
      if (matched === undefined) return decision;
      return {
        status: "allow",
        reason: "session_approval_rule",
        authorizationRef: `approval_rule:${matched.id}`,
      };
    },
  };
}

function ruleId(parts: readonly string[]): string {
  return createHash("sha256").update(JSON.stringify(parts)).digest("hex").slice(0, 24);
}

function parseStoredRule(value: unknown): SessionApprovalRule | undefined {
  if (value === null || typeof value !== "object" || Array.isArray(value)) return undefined;
  const record = value as Record<string, unknown>;
  if (
    typeof record.id !== "string" ||
    record.id.length === 0 ||
    typeof record.createdAt !== "number" ||
    !Number.isSafeInteger(record.createdAt)
  ) {
    return undefined;
  }
  if (
    record.kind === "tool" &&
    typeof record.toolName === "string" &&
    record.toolName.length > 0 &&
    record.toolName !== "workspace_request_access"
  ) {
    return {
      id: record.id,
      kind: "tool",
      toolName: record.toolName,
      createdAt: record.createdAt,
    };
  }
  if (
    record.kind === "command_prefix" &&
    typeof record.program === "string" &&
    record.program.length > 0 &&
    Array.isArray(record.argsPrefix) &&
    record.argsPrefix.every((item): item is string => typeof item === "string")
  ) {
    return {
      id: record.id,
      kind: "command_prefix",
      program: record.program,
      argsPrefix: record.argsPrefix,
      createdAt: record.createdAt,
    };
  }
  return undefined;
}
