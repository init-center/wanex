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
    const child = await this.spawnHelper();
    const process = new NativeChildTerminalProcess(
      child,
      request,
      this.startupTimeoutMs,
      this.shutdownTimeoutMs,
    );
    try {
      await process.start();
      return process;
    } catch (error) {
      await process.terminate("cancelled").catch(() => {});
      throw error;
    }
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
    const child = await this.spawnHelper();
    const process = new NativeChildProcess(
      child,
      request,
      this.startupTimeoutMs,
      this.shutdownTimeoutMs,
      inputMode === "open",
    );
    try {
      await process.start();
      return process;
    } catch (error) {
      await process.terminate("cancelled").catch(() => {});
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

class NativeChildTerminalProcess implements ChildInteractiveTerminalProcess {
  private readonly transport: NativeChildHelperTransport;
  private readonly stdout: BoundedExecutionCapture;
  private readonly eventQueue = new AsyncEventQueue<ChildInteractiveTerminalEvent>(true);
  private terminal: ChildInteractiveTerminalEvidence | undefined;
  private terminalPromise: Promise<ChildInteractiveTerminalEvidence> | undefined;
  private terminated = false;
  readonly events: AsyncIterable<ChildInteractiveTerminalEvent>;

  constructor(
    child: ChildProcessWithoutNullStreams,
    private readonly request: ChildSupervisorStartRequest,
    private readonly startupTimeoutMs: number,
    private readonly shutdownTimeoutMs: number,
  ) {
    this.transport = new NativeChildHelperTransport(
      child,
      request,
      "workspace child terminal helper",
    );
    this.stdout = new BoundedExecutionCapture(request.stdoutLimitBytes);
    this.events = this.eventQueue.iterable;
  }

  async start(): Promise<void> {
    await this.transport.writeFrame(
      {
        protocol: PROTOCOL,
        kind: "workspace_child_start",
        run_id: this.request.claim.runId,
        attempt_id: this.request.claim.attemptId,
        child_id: this.request.childId,
        claim_token_sha256: this.transport.claimTokenSha256,
        stdin_mode: "open",
        stdin_base64: "",
        program: this.request.program,
        args: this.request.args,
        cwd: this.request.cwd,
        environment: this.request.environment,
        stdout_limit_bytes: this.request.stdoutLimitBytes,
        stderr_limit_bytes: 0,
        termination_grace_ms: this.request.terminationGraceMs,
        terminal: true,
        ...(this.request.streamUnbounded === true ? { stream_unbounded: true } : {}),
        terminal_columns: this.request.terminal?.columns,
        terminal_rows: this.request.terminal?.rows,
        ...(this.request.sandbox === undefined
          ? {}
          : { sandbox: serializeSandboxSpec(this.request.sandbox) }),
      },
      "start",
    );
    const frame = await this.transport.readFrame(Date.now() + this.startupTimeoutMs);
    if (
      !this.transport.matchesAttemptIdentity(frame) ||
      frame.kind !== "workspace_child_ready" ||
      Object.keys(frame).length !== 6
    ) {
      throw this.transport.failure(
        "invalid_protocol",
        "workspace child terminal helper returned an invalid ready frame",
      );
    }
  }

  wait(): Promise<ChildInteractiveTerminalEvidence> {
    this.terminalPromise ??= this.readUntilTerminal().catch((error: unknown) => {
      this.eventQueue.fail(error);
      throw error;
    });
    return this.terminalPromise;
  }

  async write(input: Uint8Array): Promise<void> {
    if (this.terminated || this.terminal !== undefined) {
      throw new NativeChildSupervisorError(
        "write_failed",
        "workspace child terminal is closed",
      );
    }
    await this.transport.writeFrame(
      {
        protocol: PROTOCOL,
        command: "stdin",
        run_id: this.request.claim.runId,
        attempt_id: this.request.claim.attemptId,
        child_id: this.request.childId,
        claim_token_sha256: this.transport.claimTokenSha256,
        data_base64: Buffer.from(input).toString("base64"),
      },
      "stdin",
    );
  }

  async resize(size: { readonly columns: number; readonly rows: number }): Promise<void> {
    if (this.terminated || this.terminal !== undefined) {
      throw new NativeChildSupervisorError(
        "write_failed",
        "workspace child terminal is closed",
      );
    }
    await this.transport.writeFrame(
      {
        protocol: PROTOCOL,
        command: "resize",
        run_id: this.request.claim.runId,
        attempt_id: this.request.claim.attemptId,
        child_id: this.request.childId,
        claim_token_sha256: this.transport.claimTokenSha256,
        columns: size.columns,
        rows: size.rows,
      },
      "resize",
    );
  }

  async terminate(reason: "timed_out" | "cancelled"): Promise<void> {
    if (this.terminated || this.transport.isClosed || this.terminal !== undefined) return;
    this.terminated = true;
    await this.transport.writeFrame(
      {
        protocol: PROTOCOL,
        command: "terminate",
        run_id: this.request.claim.runId,
        attempt_id: this.request.claim.attemptId,
        child_id: this.request.childId,
        claim_token_sha256: this.transport.claimTokenSha256,
        reason,
      },
      "terminate",
    );
  }

  async close(): Promise<void> {
    await this.terminate("cancelled");
    await this.wait();
  }

  private async readUntilTerminal(): Promise<ChildInteractiveTerminalEvidence> {
    while (this.terminal === undefined) {
      const frame = await this.transport.readFrame();
      if (!this.transport.matchesAttemptIdentity(frame)) {
        throw this.transport.failure(
          "invalid_protocol",
          "workspace child terminal helper returned an invalid attempt identity",
        );
      }
      switch (frame.kind) {
        case "workspace_child_stdout": {
          const bytes = this.decodeOutput(frame);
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
            "workspace child terminal helper returned an unknown frame",
          );
      }
    }
    await this.transport.waitForClose(this.shutdownTimeoutMs);
    return this.terminal;
  }

  private decodeOutput(frame: Record<string, unknown>): Buffer {
    if (Object.keys(frame).length !== 7 || typeof frame.data_base64 !== "string") {
      throw this.transport.failure(
        "invalid_protocol",
        "workspace child terminal output frame is invalid",
      );
    }
    const bytes = decodeCanonicalBase64(frame.data_base64);
    if (bytes === undefined) {
      throw this.transport.failure(
        "invalid_protocol",
        "workspace child terminal output frame is invalid",
      );
    }
    return bytes;
  }
}

class NativeChildProcess implements ChildManagedProcess {
  private readonly transport: NativeChildHelperTransport;
  private readonly stdout: BoundedExecutionCapture;
  private readonly stderr: BoundedExecutionCapture;
  private readonly eventQueue: AsyncEventQueue<ChildProcessEvent>;
  private terminal: ChildTerminalEvidence | undefined;
  private terminalPromise: Promise<ChildTerminalEvidence> | undefined;
  private terminated = false;
  readonly events: AsyncIterable<ChildProcessEvent>;

  constructor(
    child: ChildProcessWithoutNullStreams,
    private readonly request: ChildSupervisorStartRequest,
    private readonly startupTimeoutMs: number,
    private readonly shutdownTimeoutMs: number,
    emitEvents: boolean,
  ) {
    if (child.pid === undefined) {
      throw new NativeChildSupervisorError(
        "spawn_failed",
        "workspace child supervisor helper has no pid",
      );
    }
    this.transport = new NativeChildHelperTransport(
      child,
      request,
      "workspace child supervisor helper",
    );
    this.stdout = new BoundedExecutionCapture(request.stdoutLimitBytes);
    this.stderr = new BoundedExecutionCapture(request.stderrLimitBytes);
    this.eventQueue = new AsyncEventQueue<ChildProcessEvent>(emitEvents);
    this.events = this.eventQueue.iterable;
  }

  async start(): Promise<void> {
    await this.transport.writeFrame(
      {
        protocol: PROTOCOL,
        kind: "workspace_child_start",
        run_id: this.request.claim.runId,
        attempt_id: this.request.claim.attemptId,
        child_id: this.request.childId,
        claim_token_sha256: this.transport.claimTokenSha256,
        stdin_mode: this.request.inputMode,
        program: this.request.program,
        args: this.request.args,
        cwd: this.request.cwd,
        environment: this.request.environment,
        stdin_base64: Buffer.from(this.request.stdin).toString("base64"),
        stdout_limit_bytes: this.request.stdoutLimitBytes,
        stderr_limit_bytes: this.request.stderrLimitBytes,
        termination_grace_ms: this.request.terminationGraceMs,
        ...(this.request.sandbox === undefined
          ? {}
          : { sandbox: serializeSandboxSpec(this.request.sandbox) }),
      },
      "start",
    );
    const frame = await this.transport.readFrame(Date.now() + this.startupTimeoutMs);
    if (
      !this.transport.matchesAttemptIdentity(frame) ||
      frame.kind !== "workspace_child_ready" ||
      Object.keys(frame).length !== 6
    ) {
      throw this.transport.failure(
        "invalid_protocol",
        "workspace child supervisor helper returned an invalid ready frame",
      );
    }
  }

  wait(): Promise<ChildTerminalEvidence> {
    this.terminalPromise ??= this.readUntilTerminal().catch(
      (error: unknown) => {
        this.eventQueue.fail(error);
        throw error;
      },
    );
    return this.terminalPromise;
  }

  async write(input: Uint8Array): Promise<void> {
    if (this.request.inputMode !== "open") {
      throw new NativeChildSupervisorError(
        "write_failed",
        "workspace child supervisor input is closed",
      );
    }
    await this.transport.writeFrame(
      {
        protocol: PROTOCOL,
        command: "stdin",
        run_id: this.request.claim.runId,
        attempt_id: this.request.claim.attemptId,
        child_id: this.request.childId,
        claim_token_sha256: this.transport.claimTokenSha256,
        data_base64: Buffer.from(input).toString("base64"),
      },
      "stdin",
    );
  }

  async closeInput(): Promise<void> {
    if (this.request.inputMode !== "open") return;
    await this.transport.writeFrame(
      {
        protocol: PROTOCOL,
        command: "stdin_close",
        run_id: this.request.claim.runId,
        attempt_id: this.request.claim.attemptId,
        child_id: this.request.childId,
        claim_token_sha256: this.transport.claimTokenSha256,
      },
      "stdin_close",
    );
  }

  async terminate(reason: "timed_out" | "cancelled"): Promise<void> {
    if (this.terminated || this.transport.isClosed || this.terminal !== undefined) return;
    this.terminated = true;
    await this.transport.writeFrame(
      {
        protocol: PROTOCOL,
        command: "terminate",
        run_id: this.request.claim.runId,
        attempt_id: this.request.claim.attemptId,
        child_id: this.request.childId,
        claim_token_sha256: this.transport.claimTokenSha256,
        reason,
      },
      "terminate",
    );
  }

  private async readUntilTerminal(): Promise<ChildTerminalEvidence> {
    while (this.terminal === undefined) {
      const frame = await this.transport.readFrame();
      if (!this.transport.matchesAttemptIdentity(frame)) {
        throw this.transport.failure(
          "invalid_protocol",
          "workspace child supervisor helper returned an invalid attempt identity",
        );
      }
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
            "workspace child supervisor helper returned an unknown frame",
          );
      }
    }
    await this.transport.waitForClose(this.shutdownTimeoutMs);
    return this.terminal;
  }

  private decodeOutput(
    frame: Record<string, unknown>,
    stream: "stdout" | "stderr",
  ): Buffer {
    if (Object.keys(frame).length !== 7 || typeof frame.data_base64 !== "string") {
      throw this.transport.failure(
        "invalid_protocol",
        `workspace child ${stream} frame is invalid`,
      );
    }
    const bytes = decodeCanonicalBase64(frame.data_base64);
    if (bytes === undefined) {
      throw this.transport.failure(
        "invalid_protocol",
        `workspace child ${stream} frame is not valid base64`,
      );
    }
    return bytes;
  }
}

function parseTerminal(
  frame: Record<string, unknown>,
  stdout: BoundedExecutionCapture,
  stderr: BoundedExecutionCapture,
): ChildTerminalEvidence {
  const keys = [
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
    "stdout_observed_bytes",
    "stderr_observed_bytes",
    "stdout_truncated",
    "stderr_truncated",
  ];
  if (
    Object.keys(frame).length !== keys.length ||
    !keys.every((key) => key in frame) ||
    (frame.exit_code !== null && !Number.isSafeInteger(frame.exit_code)) ||
    (frame.signal !== null && typeof frame.signal !== "string") ||
    !["exited", "signaled", "cancelled", "timed_out", "pipe_eof"].includes(
      String(frame.termination),
    ) ||
    !["completed", "ambiguous"].includes(String(frame.cleanup)) ||
    (frame.cleanup_error !== null && typeof frame.cleanup_error !== "string") ||
    !Number.isSafeInteger(frame.stdout_observed_bytes) ||
    !Number.isSafeInteger(frame.stderr_observed_bytes) ||
    typeof frame.stdout_truncated !== "boolean" ||
    typeof frame.stderr_truncated !== "boolean"
  ) {
    throw new NativeChildSupervisorError(
      "invalid_protocol",
      "workspace child supervisor helper returned an invalid terminal frame",
    );
  }
  const stdoutValue = outputWithEvidence(
    stdout.snapshot(),
    frame.stdout_observed_bytes as number,
    frame.stdout_truncated as boolean,
  );
  const stderrValue = outputWithEvidence(
    stderr.snapshot(),
    frame.stderr_observed_bytes as number,
    frame.stderr_truncated as boolean,
  );
  if (
    stdoutValue.observedBytes < stdoutValue.retainedBytes ||
    stderrValue.observedBytes < stderrValue.retainedBytes ||
    stdoutValue.truncated !==
      stdoutValue.observedBytes > stdoutValue.retainedBytes ||
    stderrValue.truncated !==
      stderrValue.observedBytes > stderrValue.retainedBytes
  ) {
    throw new NativeChildSupervisorError(
      "invalid_protocol",
      "workspace child terminal output evidence does not match captured output",
    );
  }
  return {
    exitCode: frame.exit_code as number | null,
    signal: frame.signal as string | null,
    termination: frame.termination as ChildTerminalEvidence["termination"],
    cleanup: frame.cleanup as ChildTerminalEvidence["cleanup"],
    ...(frame.cleanup_error === null
      ? {}
      : { cleanupError: frame.cleanup_error as string }),
    stdout: stdoutValue,
    stderr: stderrValue,
  };
}

function parseInteractiveTerminal(
  frame: Record<string, unknown>,
  output: BoundedExecutionCapture,
): ChildInteractiveTerminalEvidence {
  const keys = [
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
    "output_observed_bytes",
    "output_truncated",
  ];
  if (
    Object.keys(frame).length !== keys.length ||
    !keys.every((key) => key in frame) ||
    (frame.exit_code !== null && !Number.isSafeInteger(frame.exit_code)) ||
    (frame.signal !== null && typeof frame.signal !== "string") ||
    !["exited", "signaled", "cancelled", "timed_out", "pipe_eof"].includes(
      String(frame.termination),
    ) ||
    !["completed", "ambiguous"].includes(String(frame.cleanup)) ||
    (frame.cleanup_error !== null && typeof frame.cleanup_error !== "string") ||
    !Number.isSafeInteger(frame.output_observed_bytes) ||
    typeof frame.output_truncated !== "boolean"
  ) {
    throw new NativeChildSupervisorError(
      "invalid_protocol",
      "workspace child terminal helper returned an invalid interactive terminal frame",
    );
  }
  const value = outputWithEvidence(
    output.snapshot(),
    frame.output_observed_bytes as number,
    frame.output_truncated as boolean,
  );
  if (
    value.observedBytes < value.retainedBytes ||
    value.truncated !== (value.observedBytes > value.retainedBytes)
  ) {
    throw new NativeChildSupervisorError(
      "invalid_protocol",
      "workspace child interactive terminal output evidence does not match captured output",
    );
  }
  return {
    exitCode: frame.exit_code as number | null,
    signal: frame.signal as string | null,
    termination: frame.termination as ChildInteractiveTerminalEvidence["termination"],
    cleanup: frame.cleanup as ChildInteractiveTerminalEvidence["cleanup"],
    ...(frame.cleanup_error === null
      ? {}
      : { cleanupError: frame.cleanup_error as string }),
    output: value,
  };
}

function outputWithEvidence(
  capture: ReturnType<BoundedExecutionCapture["snapshot"]>,
  observedBytes: number,
  truncated: boolean,
): ReturnType<BoundedExecutionCapture["snapshot"]> {
  return {
    ...capture,
    observedBytes,
    truncated,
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
