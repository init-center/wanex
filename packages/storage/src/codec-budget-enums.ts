import type {
  BudgetGrantRecord,
  BudgetLimit,
  BudgetScopeRecord,
  BudgetUsage,
} from "@wanex/protocol";
import { expectOneOf, expectRecord, optionalNumber, withOptionalFields } from "./codec-common.js";
import type { BudgetAmountWire } from "./generated/storage-rpc.js";

type BudgetAmount = BudgetLimit & BudgetUsage;

export function budgetAmountToJson(amount: BudgetAmount): BudgetAmountWire {
  return {
    tokens: amount.tokens ?? null,
    cost_micros: amount.costMicros ?? null,
    wall_time_ms: amount.wallTimeMs ?? null,
    tool_calls: amount.toolCalls ?? null,
  };
}

export function expectBudgetAmount(value: unknown, name: string): BudgetAmount {
  const record = expectRecord(value, name);
  return withOptionalFields(
    {},
    {
      tokens: optionalNumber(record.tokens, `${name}.tokens`),
      costMicros: optionalNumber(record.cost_micros, `${name}.cost_micros`),
      wallTimeMs: optionalNumber(record.wall_time_ms, `${name}.wall_time_ms`),
      toolCalls: optionalNumber(record.tool_calls, `${name}.tool_calls`),
    },
  );
}

export const expectBudgetScopeKind = (value: unknown): BudgetScopeRecord["kind"] =>
  expectOneOf(value, "budget_scope.kind", "budget scope kind", [
    "session", "turn", "team_round", "plugin", "principal", "provider_model",
  ]);

export const expectBudgetWindowKind = (value: unknown): BudgetScopeRecord["windowKind"] =>
  expectOneOf(value, "budget_scope.window_kind", "budget window kind", ["run", "session", "day", "month"]);

export const expectBudgetScopeState = (value: unknown): BudgetScopeRecord["state"] =>
  expectOneOf(value, "budget_scope.state", "budget scope state", ["active", "closed"]);

export const expectBudgetGrantState = (value: unknown): BudgetGrantRecord["state"] =>
  expectOneOf(value, "budget_grant.state", "budget grant state", ["reserved", "committed", "released", "denied"]);
