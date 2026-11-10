import { expect, it, vi } from "vite-plus/test";
import type { PlanProposalRecord, SessionTurnExecutionBinding } from "@wanex/protocol";
import type { PlanStore } from "@wanex/storage/plan";
import { approvedPlanExecution } from "../src/context/plan-execution.js";

const proposal = { id: "approved-plan", revision: 2, state: "approved", source: { sessionId: "session" } } as PlanProposalRecord;
const request = { phase: "admission" as const, sessionId: "session", turnId: "execution", inputId: "execution-input", signal: new AbortController().signal,
  origin: { kind: "plan" as const, sourceRef: "approved-plan", metadata: { planRevision: 2, conversationMode: "default" } } };
const store = (value: PlanProposalRecord | null) => ({ getPlanProposal: vi.fn(async () => value) }) as unknown as PlanStore;

it.each([null, { ...proposal, state: "open" }, { ...proposal, revision: 3 }, { ...proposal, source: { sessionId: "another" } }])("rejects a Plan origin without matching durable approval: %j", async value => {
  await expect(approvedPlanExecution(store(value as PlanProposalRecord | null), request)).rejects.toThrow("approval");
});

it("admits a new approved execution but rejects forged or reused persisted turn identities", async () => {
  expect(await approvedPlanExecution(store(proposal), request)).toBe(true);
  const bound = { ...proposal, execution: { inputId: request.inputId, turnId: request.turnId, executionBindingDigest: "binding" } } as PlanProposalRecord;
  const execution = { ...request, phase: "execution" as const, executionBinding: { digest: "binding" } as SessionTurnExecutionBinding };
  expect(await approvedPlanExecution(store(bound), execution)).toBe(true);
  await expect(approvedPlanExecution(store(proposal), execution)).rejects.toThrow("submission");
  await expect(approvedPlanExecution(store(bound), { ...execution, turnId: "forged-turn" })).rejects.toThrow("submission");
  await expect(approvedPlanExecution(store(bound), { ...request, inputId: "another-input" })).rejects.toThrow("submission");
  await expect(approvedPlanExecution(store(bound), { ...execution, executionBinding: { digest: "forged" } as SessionTurnExecutionBinding })).rejects.toThrow("submission");
  await expect(approvedPlanExecution(store(proposal), { ...request, origin: { ...request.origin, metadata: { ...request.origin.metadata, conversationMode: "plan" } } })).rejects.toThrow("approval");
});
