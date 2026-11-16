import type { CoreStore } from "@wanex/storage";
import type { ToolExecutionRecord } from "@wanex/protocol";
import { readConcurrently } from "./read-model-concurrency.js";

type Call = Parameters<CoreStore["getToolExecutionByCall"]>[0];
const identity = (call: Call) => JSON.stringify([call.turnId, call.sourceMessageId, call.toolCallId]);

/** A fresh, bounded read scope. Never retained between evidence/authority passes. */
export async function readToolExecutionCalls(storage: CoreStore, calls: readonly Call[]): Promise<(ToolExecutionRecord | null)[]> {
  const turns = new Map<string, Call[]>();
  for (const call of calls) {
    const group = turns.get(call.turnId) ?? [];
    group.push(call);
    turns.set(call.turnId, group);
  }
  const captured = new Map<string, ToolExecutionRecord>();
  await readConcurrently([...turns], async ([turnId, group]) => {
    if (group.length < 2) return;
    // A Turn may contain more executions than the requested page. Missing exact
    // coordinates fall back to point reads; a bounded list is never completeness.
    try {
      const wanted = new Set(group.map(identity));
      for (const execution of await storage.listToolExecutions({ turnId, limit: Math.min(64, group.length) })) {
        if (execution.turnId === turnId && wanted.has(identity(execution))) captured.set(identity(execution), execution);
      }
    } catch { /* Point reads retain the original failure/omission behavior. */ }
  });
  return readConcurrently(calls, async call => {
    try { return captured.get(identity(call)) ?? await storage.getToolExecutionByCall(call); }
    catch { return null; }
  });
}
