import { createHash } from "node:crypto"
import { setTimeout as sleep } from "node:timers/promises"
import type { ProviderInvocationRecord, RuntimeAbortSignal } from "@wanex/protocol"
import type { ProviderError } from "../../provider/types.js"
import { throwIfAborted } from "./cancellable.js"
import type { TurnControlDrainResult } from "./run-control.js"

export class ProviderConnectionError extends Error {
  readonly code = "provider_connection_lost"
  constructor(readonly provider: ProviderError) {
    super("The model connection was interrupted and automatic retries were exhausted.")
    this.name = "ProviderConnectionError"
  }
}

export class ProviderRetryControlError extends Error {
  constructor(readonly control: Exclude<TurnControlDrainResult, { readonly status: "continue" }>) {
    super("turn control requested during provider reconnect")
    this.name = "ProviderRetryControlError"
  }
}

/** Stable across takeover; a new worker cannot reset backoff or Retry-After. */
export function providerRetryAt(invocation: Pick<ProviderInvocationRecord, "id" | "invocationNumber" | "finishedAt" | "error">): number {
  const jitter = createHash("sha256").update(invocation.id).digest().readUInt16BE(0) / 65535
  const backoff = Math.round(Math.min(5000, 250 * 2 ** Math.min(5, invocation.invocationNumber - 1)) * (0.8 + jitter * 0.4))
  const error = invocation.error
  const retryAfter = error !== null && typeof error === "object" && !Array.isArray(error) ? (error as Readonly<Record<string, import("@wanex/protocol").JsonValue>>).retryAfterMs : undefined
  // HTTP advice is a minimum; local backoff never retries earlier than it.
  const advice = typeof retryAfter === "number" && Number.isFinite(retryAfter) && retryAfter >= 0 ? retryAfter : 0
  return (invocation.finishedAt ?? 0) + Math.max(backoff, advice)
}

export async function waitForProviderRetry(
  until: number,
  signal: RuntimeAbortSignal | undefined,
  check: () => Promise<TurnControlDrainResult>,
  heartbeat: () => Promise<void>,
): Promise<void> {
  while (true) {
    throwIfAborted(signal, "provider reconnect")
    const control = await check()
    if (control.status !== "continue") throw new ProviderRetryControlError(control)
    await heartbeat()
    const remaining = until - Date.now()
    if (remaining <= 0) return
    // Bounded owned waits retain lease, durable controls and immediate signal cancellation.
    const controller = new AbortController()
    const abort = () => controller.abort()
    try {
      signal?.addEventListener("abort", abort, { once: true })
      if (signal?.aborted) controller.abort()
      await sleep(Math.min(remaining, 1000), undefined, { signal: controller.signal })
    } catch (error) {
      throwIfAborted(signal, "provider reconnect")
      throw error
    } finally {
      signal?.removeEventListener("abort", abort)
    }
  }
}
