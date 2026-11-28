import { spawn, type ChildProcessWithoutNullStreams } from "node:child_process";
import { access } from "node:fs/promises";
import { constants } from "node:fs";
import { BoundedExecutionCapture } from "./capture.js";
import { reviewedNativeLaunchEnvironment } from "./native-launch-environment.js";
import {
  AsyncEventQueue,
  NativeChildHelperTransport,
  NativeChildSupervisorError,
  PROTOCOL,
  decodeCanonicalBase64,
  positiveTimeout,
  validateRequest,
  type NativeChildSupervisorErrorCode,
} from "./native-supervisor-transport.js";
import type {
  ChildInteractiveTerminalEvent,
  ChildInteractiveTerminalEvidence,
  ChildInteractiveTerminalProcess,
  ChildManagedProcess,
  ChildProcessEvent,
  ChildProcessRun,
  ChildSupervisor,
  ChildSupervisorStartRequest,
  ChildTerminalEvidence,
} from "./supervisor-types.js";

export {
  NativeChildSupervisorError,
  type NativeChildSupervisorErrorCode,
};

const DEFAULT_STARTUP_TIMEOUT_MS = 10_000;
const DEFAULT_SHUTDOWN_TIMEOUT_MS = 2_000;
const VALID_TERMINATIONS = new Set([
  "exited",
  "signaled",
  "cancelled",
  "timed_out",
  "pipe_eof",
]);
const VALID_CLEANUPS = new Set(["completed", "ambiguous"]);

export interface NativeChildSupervisorOptions {
  readonly serviceBin: string;
  readonly serviceArgsPrefix?: readonly string[];
  readonly launchEnvironmentOverrides?: Readonly<Record<string, string>>;
  readonly startupTimeoutMs?: number;
  readonly shutdownTimeoutMs?: number;
}

export class NativeChildSupervisor implements ChildSupervisor {
  private readonly serviceBin: string;
  private readonly serviceArgsPrefix: readonly string[];
  private readonly launchEnvironment: Readonly<Record<string, string>>;
  private readonly startupTimeoutMs: number;
  private readonly shutdownTimeoutMs: number;

  constructor(options: NativeChildSupervisorOptions) {
    if (options.serviceBin.trim().length === 0) {
      throw new Error("native child supervisor serviceBin must not be empty");
    }
    this.serviceBin = options.serviceBin;
    this.serviceArgsPrefix = [...(options.serviceArgsPrefix ?? [])];
    this.launchEnvironment = reviewedNativeLaunchEnvironment(
      process.env,
      options.launchEnvironmentOverrides,
    );
    this.startupTimeoutMs = positiveTimeout(
      options.startupTimeoutMs ?? DEFAULT_STARTUP_TIMEOUT_MS,
      "startupTimeoutMs",
    );
    this.shutdownTimeoutMs = positiveTimeout(
      options.shutdownTimeoutMs ?? DEFAULT_SHUTDOWN_TIMEOUT_MS,
      "shutdownTimeoutMs",
    );
  }

  async start(request: ChildSupervisorStartRequest): Promise<ChildProcessRun> {
    return await this.spawnPipe(request, "closed");
  }

  async startManaged(
    request: ChildSupervisorStartRequest,
  ): Promise<ChildManagedProcess> {
    return await this.spawnPipe(request, "open");
  }

  async startTerminal(
    request: ChildSupervisorStartRequest,
  ): Promise<ChildInteractiveTerminalProcess> {
    if (request.terminal === undefined) {
      throw new NativeChildSupervisorError(
        "invalid_protocol",
        "workspace child terminal request is missing terminal size",
      );
    }
    validateRequest(request);
    if (request.inputMode !== "open") {
      throw new NativeChildSupervisorError(
        "invalid_protocol",
        "workspace child terminal input must remain open",
      );
    }
    return await this.startSession(
      (child) =>
        new NativeChildTerminalProcess(
          child,
          request,
          this.startupTimeoutMs,
          this.shutdownTimeoutMs,
        ),
    );
  }

  private async spawnPipe(
    request: ChildSupervisorStartRequest,
    inputMode: "closed" | "open",
  ): Promise<NativeChildProcess> {
    validateRequest(request);
    if (request.inputMode !== inputMode) {
      throw new NativeChildSupervisorError(
        "invalid_protocol",
        `workspace child supervisor request input mode must be ${inputMode}`,
      );
    }
    return await this.startSession(
      (child) =>
        new NativeChildProcess(
          child,
          request,
          this.startupTimeoutMs,
          this.shutdownTimeoutMs,
          inputMode === "open",
        ),
    );
  }

  private async startSession<
    T extends { start(): Promise<void>; terminate(reason: "cancelled"): Promise<void> },
  >(create: (child: ChildProcessWithoutNullStreams) => T): Promise<T> {
    const child = await this.spawnHelper();
    const session = create(child);
    try {
      await session.start();
      return session;
    } catch (error) {
      await session.terminate("cancelled").catch(() => {});
      throw error;
    }
  }

  private async spawnHelper(): Promise<ChildProcessWithoutNullStreams> {
    try {
      await access(this.serviceBin, constants.X_OK);
    } catch (error) {
      throw new NativeChildSupervisorError(
        "spawn_failed",
        "workspace child supervisor helper is not executable",
        error,
      );
    }
    return spawn(
      this.serviceBin,
      [...this.serviceArgsPrefix, "--workspace-child"],
      {
        detached: false,
        env: this.launchEnvironment,
        shell: false,
        windowsHide: true,
        stdio: ["pipe", "pipe", "pipe"],
      },
    );
  }
}

abstract class NativeChildSessionBase<TEvent, TEvidence> {
  protected readonly transport: NativeChildHelperTransport;
  protected readonly eventQueue: AsyncEventQueue<TEvent>;
  protected terminal: TEvidence | undefined;
  private terminalPromise: Promise<TEvidence> | undefined;
  protected terminated = false;
  readonly events: AsyncIterable<TEvent>;

  constructor(
    child: ChildProcessWithoutNullStreams,
    protected readonly request: ChildSupervisorStartRequest,
    private readonly startupTimeoutMs: number,
    private readonly shutdownTimeoutMs: number,
    protected readonly helperLabel: string,
    emitEvents: boolean,
  ) {
    if (child.pid === undefined) {
      throw new NativeChildSupervisorError(
        "spawn_failed",
        `${helperLabel} has no pid`,
      );
    }
    this.transport = new NativeChildHelperTransport(child, request, helperLabel);
    this.eventQueue = new AsyncEventQueue<TEvent>(emitEvents);
    this.events = this.eventQueue.iterable;
  }

  protected abstract startFramePayload(): Record<string, unknown>;
  protected abstract handleFrame(frame: Record<string, unknown>): void;

  async start(): Promise<void> {
    await this.transport.writeFrame(
      {
        ...this.identityFields(),
        kind: "workspace_child_start",
        program: this.request.program,
        args: this.request.args,
        cwd: this.request.cwd,
        environment: this.request.environment,
        stdout_limit_bytes: this.request.stdoutLimitBytes,
        termination_grace_ms: this.request.terminationGraceMs,
        ...(this.request.sandbox === undefined
          ? {}
          : { sandbox: serializeSandboxSpec(this.request.sandbox) }),
        ...this.startFramePayload(),
      },
      "start",
    );
    const frame = await this.transport.readFrame(Date.now() + this.startupTimeoutMs);
    if (
      !this.transport.matchesAttemptIdentity(frame) ||
      frame.kind !== "workspace_child_ready"
    ) {
      throw this.transport.failure(
        "invalid_protocol",
        `${this.helperLabel} returned an invalid ready frame`,
      );
    }
  }

  wait(): Promise<TEvidence> {
    this.terminalPromise ??= this.readUntilTerminal().catch((error: unknown) => {
      this.eventQueue.fail(error);
      throw error;
    });
    return this.terminalPromise;
  }

  async terminate(reason: "timed_out" | "cancelled"): Promise<void> {
    if (this.terminated || this.transport.isClosed || this.terminal !== undefined) {
      return;
    }
    this.terminated = true;
    await this.writeCommand("terminate", { reason });
  }

  protected identityFields(): Record<string, unknown> {
    return {
      protocol: PROTOCOL,
      run_id: this.request.claim.runId,
      attempt_id: this.request.claim.attemptId,
      child_id: this.request.childId,
      claim_token_sha256: this.transport.claimTokenSha256,
    };
  }

  protected async writeCommand(
    command: "start" | "stdin" | "stdin_close" | "resize" | "terminate",
    extra: Record<string, unknown> = {},
  ): Promise<void> {
    await this.transport.writeFrame(
      { ...this.identityFields(), command, ...extra },
      command,
    );
  }

  protected decodeOutput(
    frame: Record<string, unknown>,
    streamLabel: string,
  ): Buffer {
    if (typeof frame.data_base64 !== "string") {
      throw this.transport.failure(
        "invalid_protocol",
        `workspace child ${streamLabel} frame is invalid`,
      );
    }
    const bytes = decodeCanonicalBase64(frame.data_base64);
    if (bytes === undefined) {
      throw this.transport.failure(
        "invalid_protocol",
        `workspace child ${streamLabel} frame is not valid base64`,
      );
    }
    return bytes;
  }

  private async readUntilTerminal(): Promise<TEvidence> {
    while (this.terminal === undefined) {
      const frame = await this.transport.readFrame();
      if (!this.transport.matchesAttemptIdentity(frame)) {
        throw this.transport.failure(
          "invalid_protocol",
          `${this.helperLabel} returned an invalid attempt identity`,
        );
      }
      this.handleFrame(frame);
    }
    await this.transport.waitForClose(this.shutdownTimeoutMs);
    return this.terminal;
  }
}

class NativeChildTerminalProcess
  extends NativeChildSessionBase<
    ChildInteractiveTerminalEvent,
    ChildInteractiveTerminalEvidence
  >
  implements ChildInteractiveTerminalProcess
{
  private readonly stdout: BoundedExecutionCapture;

  constructor(
    child: ChildProcessWithoutNullStreams,
    request: ChildSupervisorStartRequest,
    startupTimeoutMs: number,
    shutdownTimeoutMs: number,
  ) {
    super(
      child,
      request,
      startupTimeoutMs,
      shutdownTimeoutMs,
      "workspace child terminal helper",
      true,
    );
    this.stdout = new BoundedExecutionCapture(request.stdoutLimitBytes);
  }

  protected startFramePayload(): Record<string, unknown> {
    return {
      stdin_mode: "open",
      stdin_base64: "",
      stderr_limit_bytes: 0,
      terminal: true,
      ...(this.request.streamUnbounded === true ? { stream_unbounded: true } : {}),
      terminal_columns: this.request.terminal?.columns,
      terminal_rows: this.request.terminal?.rows,
    };
  }

  async write(input: Uint8Array): Promise<void> {
    if (this.terminated || this.terminal !== undefined) {
      throw new NativeChildSupervisorError(
        "write_failed",
        "workspace child terminal is closed",
      );
    }
    await this.writeCommand("stdin", {
      data_base64: Buffer.from(input).toString("base64"),
    });
  }

  async resize(size: { readonly columns: number; readonly rows: number }): Promise<void> {
    if (this.terminated || this.terminal !== undefined) {
      throw new NativeChildSupervisorError(
        "write_failed",
        "workspace child terminal is closed",
      );
    }
    await this.writeCommand("resize", {
      columns: size.columns,
      rows: size.rows,
    });
  }

  async close(): Promise<void> {
    await this.terminate("cancelled");
    await this.wait();
  }

  protected handleFrame(frame: Record<string, unknown>): void {
    switch (frame.kind) {
      case "workspace_child_stdout": {
        const bytes = this.decodeOutput(frame, "terminal output");
        this.stdout.append(bytes);
        this.eventQueue.push({ type: "data", bytes });
        break;
      }
      case "workspace_child_terminal":
        this.terminal = parseInteractiveTerminal(frame, this.stdout);
        this.eventQueue.push({ type: "terminal", evidence: this.terminal });
        this.eventQueue.close();
        break;
      default:
        throw this.transport.failure(
          "invalid_protocol",
          `${this.helperLabel} returned an unknown frame`,
        );
    }
  }
}

class NativeChildProcess
  extends NativeChildSessionBase<ChildProcessEvent, ChildTerminalEvidence>
  implements ChildManagedProcess
{
  private readonly stdout: BoundedExecutionCapture;
  private readonly stderr: BoundedExecutionCapture;

  constructor(
    child: ChildProcessWithoutNullStreams,
    request: ChildSupervisorStartRequest,
    startupTimeoutMs: number,
    shutdownTimeoutMs: number,
    emitEvents: boolean,
  ) {
    super(
      child,
      request,
      startupTimeoutMs,
      shutdownTimeoutMs,
      "workspace child supervisor helper",
      emitEvents,
    );
    this.stdout = new BoundedExecutionCapture(request.stdoutLimitBytes);
    this.stderr = new BoundedExecutionCapture(request.stderrLimitBytes);
  }

  protected startFramePayload(): Record<string, unknown> {
    return {
      stdin_mode: this.request.inputMode,
      stdin_base64: Buffer.from(this.request.stdin).toString("base64"),
      stderr_limit_bytes: this.request.stderrLimitBytes,
    };
  }

  async write(input: Uint8Array): Promise<void> {
    if (this.request.inputMode !== "open") {
      throw new NativeChildSupervisorError(
        "write_failed",
        "workspace child supervisor input is closed",
      );
    }
    await this.writeCommand("stdin", {
      data_base64: Buffer.from(input).toString("base64"),
    });
  }

  async closeInput(): Promise<void> {
    if (this.request.inputMode !== "open") return;
    await this.writeCommand("stdin_close");
  }

  protected handleFrame(frame: Record<string, unknown>): void {
    switch (frame.kind) {
      case "workspace_child_stdout": {
        const bytes = this.decodeOutput(frame, "stdout");
        this.stdout.append(bytes);
        this.eventQueue.push({ type: "stdout", bytes });
        break;
      }
      case "workspace_child_stderr": {
        const bytes = this.decodeOutput(frame, "stderr");
        this.stderr.append(bytes);
        this.eventQueue.push({ type: "stderr", bytes });
        break;
      }
      case "workspace_child_terminal":
        this.terminal = parseTerminal(frame, this.stdout, this.stderr);
        this.eventQueue.push({ type: "terminal", evidence: this.terminal });
        this.eventQueue.close();
        break;
      default:
        throw this.transport.failure(
          "invalid_protocol",
          `${this.helperLabel} returned an unknown frame`,
        );
    }
  }
}

interface ParsedTerminalHeader {
  readonly exitCode: number | null;
  readonly signal: string | null;
  readonly termination: ChildTerminalEvidence["termination"];
  readonly cleanup: ChildTerminalEvidence["cleanup"];
  readonly cleanupError?: string;
}

const BASE_TERMINAL_KEYS = [
  "protocol",
  "kind",
  "run_id",
  "attempt_id",
  "child_id",
  "claim_token_sha256",
  "exit_code",
  "signal",
  "termination",
  "cleanup",
  "cleanup_error",
] as const;

function parseTerminalHeader(
  frame: Record<string, unknown>,
  extraKeys: readonly string[],
  errorMessage: string,
): ParsedTerminalHeader {
  if (
    !BASE_TERMINAL_KEYS.every((key) => key in frame) ||
    !extraKeys.every((key) => key in frame) ||
    (frame.exit_code !== null && !Number.isSafeInteger(frame.exit_code)) ||
    (frame.signal !== null && typeof frame.signal !== "string") ||
    !VALID_TERMINATIONS.has(String(frame.termination)) ||
    !VALID_CLEANUPS.has(String(frame.cleanup)) ||
    (frame.cleanup_error !== null && typeof frame.cleanup_error !== "string")
  ) {
    throw new NativeChildSupervisorError("invalid_protocol", errorMessage);
  }
  return {
    exitCode: frame.exit_code as number | null,
    signal: frame.signal as string | null,
    termination: frame.termination as ChildTerminalEvidence["termination"],
    cleanup: frame.cleanup as ChildTerminalEvidence["cleanup"],
    ...(frame.cleanup_error === null
      ? {}
      : { cleanupError: frame.cleanup_error as string }),
  };
}

function parseOutputEvidence(
  capture: BoundedExecutionCapture,
  observedBytes: unknown,
  truncated: unknown,
  frameError: string,
  mismatchError: string,
): ReturnType<BoundedExecutionCapture["snapshot"]> {
  if (!Number.isSafeInteger(observedBytes) || typeof truncated !== "boolean") {
    throw new NativeChildSupervisorError("invalid_protocol", frameError);
  }
  const value = {
    ...capture.snapshot(),
    observedBytes: observedBytes as number,
    truncated,
  };
  if (
    value.observedBytes < value.retainedBytes ||
    value.truncated !== value.observedBytes > value.retainedBytes
  ) {
    throw new NativeChildSupervisorError("invalid_protocol", mismatchError);
  }
  return value;
}

function parseTerminal(
  frame: Record<string, unknown>,
  stdout: BoundedExecutionCapture,
  stderr: BoundedExecutionCapture,
): ChildTerminalEvidence {
  const frameError =
    "workspace child supervisor helper returned an invalid terminal frame";
  const mismatchError =
    "workspace child terminal output evidence does not match captured output";
  const header = parseTerminalHeader(
    frame,
    [
      "stdout_observed_bytes",
      "stderr_observed_bytes",
      "stdout_truncated",
      "stderr_truncated",
    ],
    frameError,
  );
  return {
    ...header,
    stdout: parseOutputEvidence(
      stdout,
      frame.stdout_observed_bytes,
      frame.stdout_truncated,
      frameError,
      mismatchError,
    ),
    stderr: parseOutputEvidence(
      stderr,
      frame.stderr_observed_bytes,
      frame.stderr_truncated,
      frameError,
      mismatchError,
    ),
  };
}

function parseInteractiveTerminal(
  frame: Record<string, unknown>,
  output: BoundedExecutionCapture,
): ChildInteractiveTerminalEvidence {
  const frameError =
    "workspace child terminal helper returned an invalid interactive terminal frame";
  const mismatchError =
    "workspace child interactive terminal output evidence does not match captured output";
  const header = parseTerminalHeader(
    frame,
    ["output_observed_bytes", "output_truncated"],
    frameError,
  );
  return {
    ...header,
    output: parseOutputEvidence(
      output,
      frame.output_observed_bytes,
      frame.output_truncated,
      frameError,
      mismatchError,
    ),
  };
}

function serializeSandboxSpec(
  spec: NonNullable<ChildSupervisorStartRequest["sandbox"]>,
): Record<string, unknown> {
  return {
    mode: spec.mode,
    writable_roots: [...spec.writableRoots],
    ...(spec.readOnlySubpaths === undefined || spec.readOnlySubpaths.length === 0
      ? {}
      : { read_only_subpaths: [...spec.readOnlySubpaths] }),
    network: spec.network,
    ...(spec.tempDir === undefined ? {} : { temp_dir: spec.tempDir }),
  };
}
