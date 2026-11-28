import { createHash } from "node:crypto";
import type { ChildSupervisorStartRequest } from "./supervisor-types.js";

export interface NativeChildHelperProcess {
  readonly stdin: {
    on(event: "error", listener: () => void): unknown;
    write(chunk: string, callback: (error?: Error | null) => void): unknown;
  };
  readonly stdout: {
    on(event: "data", listener: (chunk: Buffer) => void): unknown;
    pause(): unknown;
    resume(): unknown;
  };
  readonly stderr: {
    on(event: "data", listener: (chunk: Buffer) => void): unknown;
  };
  once(event: "error", listener: (error: Error) => void): unknown;
  once(
    event: "close",
    listener: (code: number | null, signal: NodeJS.Signals | null) => void,
  ): unknown;
}

export const PROTOCOL = 1;
export const MAX_FRAME_BYTES = 2 * 1024 * 1024;
const MAX_STDERR_BYTES = 8 * 1024;
const STDOUT_HIGH_WATER_BYTES = MAX_FRAME_BYTES * 2;
const STDOUT_LOW_WATER_BYTES = MAX_FRAME_BYTES;

const BASE64_PATTERN = /^[A-Za-z0-9+/]*={0,2}$/u;
const DOUBLE_PAD_CANONICAL_CHARS = new Set(["A", "Q", "g", "w"]);
const SINGLE_PAD_CANONICAL_CHARS = new Set([
  "A",
  "E",
  "I",
  "M",
  "Q",
  "U",
  "Y",
  "c",
  "g",
  "k",
  "o",
  "s",
  "w",
  "0",
  "4",
  "8",
]);

export type NativeChildSupervisorErrorCode =
  | "spawn_failed"
  | "startup_timeout"
  | "invalid_protocol"
  | "helper_exited"
  | "write_failed"
  | "shutdown_failed";

export class NativeChildSupervisorError extends Error {
  readonly code: NativeChildSupervisorErrorCode;

  constructor(
    code: NativeChildSupervisorErrorCode,
    message: string,
    cause?: unknown,
  ) {
    super(message, cause === undefined ? undefined : { cause });
    this.name = "NativeChildSupervisorError";
    this.code = code;
  }
}

/**
 * Shared NDJSON frame transport over the native `--workspace-child` helper process.
 * - Precomputes `claimTokenSha256` once per child instead of per frame.
 * - Buffers complete chunks with stdout backpressure so multi-frame bursts never
 *   truncate mid-JSON while still enforcing `MAX_FRAME_BYTES` per frame.
 */
export class NativeChildHelperTransport {
  readonly claimTokenSha256: string;
  private stdoutChunks: Buffer<ArrayBufferLike>[] = [];
  private stdoutQueuedBytes = 0;
  private stdoutPaused = false;
  private stderrBuffer: Buffer<ArrayBufferLike> = Buffer.alloc(0);
  private closed = false;
  private exitCode: number | null = null;
  private signal: NodeJS.Signals | null = null;
  private spawnError: Error | undefined;
  private readonly progressWaiters = new Set<() => void>();

  constructor(
    private readonly child: NativeChildHelperProcess,
    readonly request: ChildSupervisorStartRequest,
    private readonly label: string,
  ) {
    this.claimTokenSha256 = claimTokenHash(request.claim.claimToken);
    child.stdin.on("error", () => {});
    child.stdout.on("data", (chunk: Buffer) => {
      if (chunk.length === 0) return;
      this.stdoutChunks.push(chunk);
      this.stdoutQueuedBytes += chunk.length;
      if (!this.stdoutPaused && this.stdoutQueuedBytes >= STDOUT_HIGH_WATER_BYTES) {
        this.stdoutPaused = true;
        child.stdout.pause();
      }
      this.notifyProgress();
    });
    child.stderr.on("data", (chunk: Buffer) => {
      this.stderrBuffer = appendBoundedBuffer(
        this.stderrBuffer,
        chunk,
        MAX_STDERR_BYTES,
      );
      this.notifyProgress();
    });
    child.once("error", (error) => {
      this.spawnError = error;
      this.notifyProgress();
    });
    child.once("close", (code, signal) => {
      this.closed = true;
      this.exitCode = code;
      this.signal = signal;
      this.notifyProgress();
    });
  }

  get isClosed(): boolean {
    return this.closed;
  }

  matchesAttemptIdentity(frame: Record<string, unknown>): boolean {
    return (
      frame.protocol === PROTOCOL &&
      frame.run_id === this.request.claim.runId &&
      frame.attempt_id === this.request.claim.attemptId &&
      frame.child_id === this.request.childId &&
      frame.claim_token_sha256 === this.claimTokenSha256
    );
  }

  async writeFrame(
    frame: Record<string, unknown>,
    operation: "start" | "stdin" | "stdin_close" | "resize" | "terminate",
  ): Promise<void> {
    const encoded = `${JSON.stringify(frame)}\n`;
    await new Promise<void>((resolve, reject) => {
      this.child.stdin.write(encoded, (error) => {
        if (error === null || error === undefined) {
          resolve();
        } else {
          reject(
            this.failure(
              "write_failed",
              `${this.label} ${operation} command write failed`,
              error,
            ),
          );
        }
      });
    });
  }

  async readFrame(
    deadline = Number.POSITIVE_INFINITY,
  ): Promise<Record<string, unknown>> {
    while (true) {
      const line = this.takeNextLine();
      if (line !== undefined) {
        if (line.length > MAX_FRAME_BYTES) {
          throw this.failure(
            "invalid_protocol",
            `${this.label} frame exceeded its limit`,
          );
        }
        const trimmed =
          line.at(-1) === 0x0d ? line.subarray(0, line.length - 1) : line;
        let value: unknown;
        try {
          value = JSON.parse(trimmed.toString("utf8"));
        } catch (error) {
          throw this.failure(
            "invalid_protocol",
            `${this.label} returned invalid JSON`,
            error,
          );
        }
        if (value === null || typeof value !== "object" || Array.isArray(value)) {
          throw this.failure(
            "invalid_protocol",
            `${this.label} returned a non-object frame`,
          );
        }
        return value as Record<string, unknown>;
      }
      if (this.stdoutQueuedBytes > MAX_FRAME_BYTES) {
        throw this.failure(
          "invalid_protocol",
          `${this.label} frame exceeded its limit`,
        );
      }
      if (this.spawnError !== undefined) {
        throw new NativeChildSupervisorError(
          "spawn_failed",
          `${this.label} failed to spawn`,
          this.spawnError,
        );
      }
      if (this.closed) {
        throw this.failure(
          "helper_exited",
          `${this.label} exited before terminal evidence`,
        );
      }
      await this.waitForProgress(deadline);
    }
  }

  async waitForClose(timeoutMs: number): Promise<void> {
    if (this.closed) return;
    const closed = await new Promise<boolean>((resolve) => {
      const timer = setTimeout(() => resolve(false), timeoutMs);
      this.child.once("close", () => {
        clearTimeout(timer);
        resolve(true);
      });
    });
    if (!closed) {
      throw this.failure(
        "shutdown_failed",
        `${this.label} did not exit before its deadline`,
      );
    }
  }

  failure(
    code: NativeChildSupervisorErrorCode,
    message: string,
    cause?: unknown,
  ): NativeChildSupervisorError {
    const status =
      this.signal === null
        ? `exit=${String(this.exitCode)}`
        : `signal=${this.signal}`;
    const diagnostic = this.stderrBuffer.toString("utf8").trim();
    return new NativeChildSupervisorError(
      code,
      `${message}; ${status}${diagnostic.length === 0 ? "" : `; stderr=${diagnostic}`}`,
      cause,
    );
  }

  private takeNextLine(): Buffer<ArrayBufferLike> | undefined {
    if (this.stdoutChunks.length === 0) return undefined;
    let scannedBytes = 0;
    for (let index = 0; index < this.stdoutChunks.length; index += 1) {
      const chunk = this.stdoutChunks[index]!;
      const newline = chunk.indexOf(0x0a);
      if (newline >= 0) {
        const prefix = this.stdoutChunks.slice(0, index);
        const head = chunk.subarray(0, newline);
        const tail = chunk.subarray(newline + 1);
        const remaining = this.stdoutChunks.slice(index + 1);
        if (tail.length > 0) remaining.unshift(tail);
        this.stdoutChunks = remaining;
        this.stdoutQueuedBytes -= scannedBytes + newline + 1;
        this.maybeResumeStdout();
        return prefix.length === 0
          ? head
          : Buffer.concat([...prefix, head], scannedBytes + newline);
      }
      scannedBytes += chunk.length;
    }
    return undefined;
  }

  private maybeResumeStdout(): void {
    if (this.stdoutPaused && this.stdoutQueuedBytes <= STDOUT_LOW_WATER_BYTES) {
      this.stdoutPaused = false;
      this.child.stdout.resume();
    }
  }

  private async waitForProgress(deadline: number): Promise<void> {
    const remaining = deadline - Date.now();
    if (remaining <= 0) {
      throw this.failure("startup_timeout", `${this.label} timed out`);
    }
    await new Promise<void>((resolve, reject) => {
      let settled = false;
      const finish = (error?: Error): void => {
        if (settled) return;
        settled = true;
        if (timer !== undefined) clearTimeout(timer);
        this.progressWaiters.delete(progress);
        error === undefined ? resolve() : reject(error);
      };
      const progress = (): void => finish();
      const timer = Number.isFinite(remaining)
        ? setTimeout(
            () => finish(this.failure("startup_timeout", `${this.label} timed out`)),
            remaining,
          )
        : undefined;
      this.progressWaiters.add(progress);
    });
  }

  private notifyProgress(): void {
    for (const notify of this.progressWaiters) notify();
  }
}

/**
 * Decodes strict canonical RFC 4648 base64 in a single pass (zero re-encoding).
 * Returns `undefined` when non-canonical padding or invalid characters are present.
 */
export function decodeCanonicalBase64(value: string): Buffer | undefined {
  if (value.length === 0) return Buffer.alloc(0);
  if (value.length % 4 !== 0 || !BASE64_PATTERN.test(value)) return undefined;
  if (value.endsWith("==")) {
    if (!DOUBLE_PAD_CANONICAL_CHARS.has(value[value.length - 3]!)) return undefined;
  } else if (value.endsWith("=")) {
    if (!SINGLE_PAD_CANONICAL_CHARS.has(value[value.length - 2]!)) return undefined;
  }
  return Buffer.from(value, "base64");
}

export function claimTokenHash(value: string): string {
  return createHash("sha256").update(value, "utf8").digest("hex");
}

export function validateRequest(request: ChildSupervisorStartRequest): void {
  if (
    !/^[A-Za-z0-9_.:-]{1,256}$/u.test(request.claim.runId) ||
    !/^[A-Za-z0-9_.:-]{1,256}$/u.test(request.claim.attemptId) ||
    !/^[A-Za-z0-9_.:-]{1,256}$/u.test(request.childId) ||
    request.claim.claimToken.length < 32 ||
    request.claim.claimToken.length > 512 ||
    request.claim.claimToken.includes("\0") ||
    request.program.trim().length === 0 ||
    request.program.includes("\0") ||
    request.cwd.length === 0 ||
    request.cwd.includes("\0") ||
    request.args.some((arg) => arg.includes("\0"))
  ) {
    throw new Error(
      "workspace child supervisor request contains invalid input",
    );
  }
  if (request.inputMode !== "closed" && request.inputMode !== "open") {
    throw new Error("workspace child supervisor input mode is invalid");
  }
  nonNegativeInteger(request.stdoutLimitBytes, "stdoutLimitBytes");
  nonNegativeInteger(request.stderrLimitBytes, "stderrLimitBytes");
  positiveInteger(request.terminationGraceMs, "terminationGraceMs");
  if (request.terminal !== undefined) {
    validateTerminalSize(request.terminal);
    if (request.inputMode !== "open") {
      throw new Error("workspace child terminal input must remain open");
    }
  }
  if (request.sandbox !== undefined) {
    if (
      request.sandbox.mode !== "read_only" &&
      request.sandbox.mode !== "workspace_write"
    ) {
      throw new Error("workspace child sandbox mode is invalid");
    }
    if (
      request.sandbox.network !== "denied" &&
      request.sandbox.network !== "unrestricted"
    ) {
      throw new Error("workspace child sandbox network is invalid");
    }
    if (
      request.sandbox.mode === "read_only" &&
      request.sandbox.writableRoots.length > 0
    ) {
      throw new Error("workspace child read-only sandbox cannot grant writable roots");
    }
  }
}

export function positiveTimeout(value: number, name: string): number {
  positiveInteger(value, name);
  return value;
}

function validateTerminalSize(size: {
  readonly columns: number;
  readonly rows: number;
}): void {
  if (
    !Number.isSafeInteger(size.columns) ||
    !Number.isSafeInteger(size.rows) ||
    size.columns < 1 ||
    size.columns > 1_000 ||
    size.rows < 1 ||
    size.rows > 1_000
  ) {
    throw new Error("workspace child terminal size must be between 1 and 1000");
  }
}

function positiveInteger(value: number, name: string): void {
  if (!Number.isSafeInteger(value) || value <= 0) {
    throw new Error(
      `workspace child supervisor ${name} must be a positive integer`,
    );
  }
}

function nonNegativeInteger(value: number, name: string): void {
  if (!Number.isSafeInteger(value) || value < 0) {
    throw new Error(
      `workspace child supervisor ${name} must be a non-negative integer`,
    );
  }
}

function appendBoundedBuffer(
  current: Buffer,
  chunk: Buffer,
  limit: number,
): Buffer {
  if (current.length >= limit) return current;
  return Buffer.concat([current, chunk.subarray(0, limit - current.length)]);
}

/**
 * O(1)-dequeue async event queue. When `enabled` is `false` (closed-stdin `start()`
 * runs that never expose `.events`), pushed events are discarded so output chunks
 * are not duplicated in memory.
 */
export class AsyncEventQueue<T> {
  #values: Array<T | undefined> = [];
  #head = 0;
  readonly #waiters: Array<{
    readonly resolve: (value: IteratorResult<T>) => void;
    readonly reject: (error: unknown) => void;
  }> = [];
  #closed = false;
  #failure: unknown;

  constructor(private readonly enabled = true) {}

  readonly iterable: AsyncIterable<T> = {
    [Symbol.asyncIterator]: () => ({ next: async () => await this.next() }),
  };

  push(value: T): void {
    if (!this.enabled || this.#closed) return;
    const waiter = this.#waiters.shift();
    if (waiter === undefined) this.#values.push(value);
    else waiter.resolve({ done: false, value });
  }

  close(): void {
    if (this.#closed) return;
    this.#closed = true;
    for (const waiter of this.#waiters.splice(0)) {
      waiter.resolve({ done: true, value: undefined });
    }
  }

  fail(error: unknown): void {
    if (this.#closed) return;
    this.#closed = true;
    this.#failure = error;
    for (const waiter of this.#waiters.splice(0)) waiter.reject(error);
  }

  private async next(): Promise<IteratorResult<T>> {
    if (this.#head < this.#values.length) {
      const value = this.#values[this.#head]!;
      this.#values[this.#head] = undefined;
      this.#head += 1;
      if (this.#head >= 64 && this.#head * 2 >= this.#values.length) {
        this.#values = this.#values.slice(this.#head);
        this.#head = 0;
      }
      return { done: false, value };
    }
    if (this.#failure !== undefined) throw this.#failure;
    if (this.#closed) return { done: true, value: undefined };
    return await new Promise<IteratorResult<T>>((resolve, reject) => {
      this.#waiters.push({ resolve, reject });
    });
  }
}
