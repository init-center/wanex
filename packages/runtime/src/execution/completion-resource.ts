import type { SettleSessionTurnRequest } from "@wanex/protocol";

export type ExecutionCompletionOutcome =
  | SettleSessionTurnRequest["outcome"]
  | "suspended"
  | "abandoned";

/** Process-local owned resource. Completion must join all work it constructed. */
export interface ExecutionCompletionResource {
  complete(completion: {
    readonly outcome: ExecutionCompletionOutcome;
  }): Promise<void | { readonly outcome: "failed" | "recovery_required" }>;
}

/** One completion per execution attempt, including failure and ownership loss. */
export class ExecutionCompletionOwner {
  private completion: Promise<"completed" | "failed" | "recovery_required"> | undefined;

  constructor(
    private readonly resource?: ExecutionCompletionResource,
    private readonly assertExecutionOwner?: () => void,
  ) {}

  get started(): boolean {
    return this.resource !== undefined && this.completion !== undefined;
  }

  async complete(
    outcome: ExecutionCompletionOutcome,
  ): Promise<"completed" | "failed" | "recovery_required"> {
    this.completion ??= Promise.resolve()
      .then(async () => {
        const result = await this.resource?.complete({ outcome });
        return result?.outcome ?? "completed";
      })
      .catch(() => "recovery_required" as const);
    return await this.completion;
  }

  async prepareSettlement(request: SettleSessionTurnRequest): Promise<SettleSessionTurnRequest> {
    const completion = await this.complete(request.outcome);
    // Resource cleanup may outlive the last runner heartbeat. Native settlement
    // still fences the lease; this guard also honors process-local shutdown.
    this.assertExecutionOwner?.();
    if (completion === "completed") return request;
    return {
      sessionId: request.sessionId,
      turnId: request.turnId,
      attemptId: request.attemptId,
      inputId: request.inputId,
      jobId: request.jobId,
      workerId: request.workerId,
      leaseToken: request.leaseToken,
      outcome: completion,
      error: {
        code: "execution_resource_completion_failed",
        message:
          completion === "failed"
            ? "Execution resource failed"
            : "Execution resource requires recovery",
      },
      reason:
        completion === "failed"
          ? "Execution resource failed"
          : "Execution resource requires recovery",
    };
  }
}
