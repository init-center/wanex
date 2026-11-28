import { mkdtemp, realpath, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { isAbsolute, join, resolve } from "node:path";
import type {
  ExecutionCapabilitySnapshot,
  ExecutionEnvironmentBinding,
  ExecutionEnvironmentDescriptor,
  ExecutionPolicySnapshot,
} from "@wanex/protocol";
import {
  ExecutionEnvironmentClosedError,
  UnsupportedExecutionCapabilityError,
} from "./errors.js";
import { createExecutionEnvironmentBinding } from "./environment-binding.js";
import { normalizeExecutionPolicy } from "./policy.js";
import { MacosSeatbeltExecutionEnvironment } from "./macos/environment.js";
import type {
  BindExecutionScopeRequest,
  ExecutionEnvironment,
  ExecutionScope,
  NativeExecutionEnvironmentOptions,
} from "./types.js";
import type {
  ChildInteractiveTerminalProcess,
  ChildManagedProcess,
  ChildProcessRun,
  ChildSandboxSpec,
  ChildSupervisor,
  ChildSupervisorStartRequest,
} from "./supervisor-types.js";

const LINUX_PROVIDER_ID = "wanex.execution.linux-sandbox";
const WINDOWS_PROVIDER_ID = "wanex.execution.windows-sandbox";
const PROVIDER_REVISION = "1";

export interface PlatformSandboxExecutionEnvironmentOptions {
  readonly environmentId: string;
  readonly providerRevision?: string;
  readonly childSupervisor: ChildSupervisor;
  readonly nativeEnvironmentFactory: (
    options: NativeExecutionEnvironmentOptions,
  ) => ExecutionEnvironment;
  readonly launchEnvironmentOverrides?: Readonly<Record<string, string>>;
  readonly defaultOutputLimitBytes?: number;
  readonly maxOutputLimitBytes?: number;
  readonly maxStdinBytes?: number;
  readonly terminationGraceMs?: number;
  readonly cleanupTimeoutMs?: number;
  readonly platform?: NodeJS.Platform;
}

export interface HelperSandboxProjectionInput {
  readonly policy: ExecutionPolicySnapshot;
  readonly roots: readonly { readonly id: string; readonly path: string }[];
  readonly tempDir?: string;
}

/**
 * Projects an admitted ExecutionPolicySnapshot + canonical roots into the structured
 * native helper sandbox specification consumed by `wanex-system-service --workspace-child`.
 */
export function projectHelperSandboxSpec(
  input: HelperSandboxProjectionInput,
): ChildSandboxSpec | undefined {
  const policy = normalizeExecutionPolicy(input.policy);
  if (policy.isolation === "none" && policy.network === "unrestricted") {
    return undefined;
  }
  const byId = new Map<string, string>();
  for (const root of input.roots) {
    if (byId.has(root.id)) {
      throw new Error(`execution filesystem root binding is duplicated: ${root.id}`);
    }
    byId.set(root.id, root.path);
  }
  const policyIds = new Set(policy.filesystem.roots.map((root) => root.id));
  for (const id of byId.keys()) {
    if (!policyIds.has(id)) {
      throw new Error(`execution filesystem root binding is unexpected: ${id}`);
    }
  }
  const writableRoots: string[] = [];
  const readOnlySubpaths: string[] = [];

  for (const rootPolicy of policy.filesystem.roots) {
    const rootPath = byId.get(rootPolicy.id);
    if (rootPath === undefined) {
      throw new Error(`execution filesystem root binding is missing: ${rootPolicy.id}`);
    }
    const hasMutation = rootPolicy.effects.some(
      (effect) => effect === "write" || effect === "create" || effect === "remove",
    );
    if (hasMutation) {
      writableRoots.push(rootPath);
      for (const rel of rootPolicy.readOnlyPaths ?? []) {
        readOnlySubpaths.push(join(rootPath, rel));
      }
    }
  }

  const dedupedReadOnlySubpaths = [...new Set(readOnlySubpaths)].sort();
  if (dedupedReadOnlySubpaths.length > 64) {
    throw new Error("execution sandbox read-only subpaths exceed limit of 64");
  }

  const mode = writableRoots.length > 0 ? "workspace_write" : "read_only";
  return {
    mode,
    writableRoots: mode === "workspace_write" ? [...new Set(writableRoots)].sort() : [],
    ...(dedupedReadOnlySubpaths.length === 0
      ? {}
      : { readOnlySubpaths: dedupedReadOnlySubpaths }),
    network: policy.network,
    ...(mode === "workspace_write" && input.tempDir !== undefined
      ? { tempDir: input.tempDir }
      : {}),
  };
}

class HelperSandboxChildSupervisor implements ChildSupervisor {
  readonly #delegate: ChildSupervisor;
  readonly #startManaged: NonNullable<ChildSupervisor["startManaged"]>;
  readonly #sandbox: ChildSandboxSpec | undefined;
  readonly #nullDevice: string;

  constructor(options: {
    readonly delegate: ChildSupervisor;
    readonly sandbox: ChildSandboxSpec | undefined;
    readonly platform: "linux" | "win32";
  }) {
    if (options.delegate.startManaged === undefined) {
      throw new Error("OS sandbox requires a managed child supervisor");
    }
    this.#delegate = options.delegate;
    this.#startManaged = options.delegate.startManaged.bind(options.delegate);
    this.#sandbox = options.sandbox;
    this.#nullDevice = options.platform === "win32" ? "NUL" : "/dev/null";
  }

  async start(request: ChildSupervisorStartRequest): Promise<ChildProcessRun> {
    return await this.#delegate.start(this.#decorate(request));
  }

  async startManaged(request: ChildSupervisorStartRequest): Promise<ChildManagedProcess> {
    return await this.#startManaged(this.#decorate(request));
  }

  async startTerminal(
    request: ChildSupervisorStartRequest,
  ): Promise<ChildInteractiveTerminalProcess> {
    const startTerminal = this.#delegate.startTerminal;
    if (startTerminal === undefined) {
      throw new Error("OS sandbox terminal supervisor is unavailable");
    }
    return await startTerminal.call(this.#delegate, this.#decorate(request));
  }

  #decorate(request: ChildSupervisorStartRequest): ChildSupervisorStartRequest {
    if (this.#sandbox === undefined) return request;
    return {
      ...request,
      environment: {
        ...request.environment,
        GIT_CONFIG_GLOBAL: this.#nullDevice,
        GIT_CONFIG_NOSYSTEM: "1",
        ...(this.#sandbox.tempDir === undefined
          ? {}
          : {
              TMPDIR: this.#sandbox.tempDir,
              TMP: this.#sandbox.tempDir,
              TEMP: this.#sandbox.tempDir,
            }),
      },
      sandbox: this.#sandbox,
    };
  }
}

class HelperSandboxEnvironmentCore implements ExecutionEnvironment {
  readonly descriptor: ExecutionEnvironmentDescriptor;
  readonly capabilities: ExecutionCapabilitySnapshot;
  readonly #options: PlatformSandboxExecutionEnvironmentOptions;
  readonly #targetPlatform: "linux" | "win32";
  readonly #scopes = new Set<HelperSandboxExecutionScope>();
  readonly #scopeIds = new Set<string>();
  readonly #pendingBinds = new Set<Promise<ExecutionScope>>();
  #closed = false;
  #closePromise: Promise<void> | undefined;

  constructor(
    options: PlatformSandboxExecutionEnvironmentOptions,
    targetPlatform: "linux" | "win32",
    providerId: string,
    kind: string,
    networkEnforcement: "os" | "none",
  ) {
    requireOpaqueId(options.environmentId, "environmentId");
    const hostPlatform = options.platform ?? process.platform;
    if (hostPlatform !== targetPlatform) {
      throw new UnsupportedExecutionCapabilityError(`${targetPlatform}.sandbox`);
    }
    if (options.childSupervisor.startManaged === undefined) {
      throw new UnsupportedExecutionCapabilityError("process.managed");
    }
    this.#options = options;
    this.#targetPlatform = targetPlatform;
    this.descriptor = Object.freeze({
      revision: 1,
      environmentId: options.environmentId,
      providerId,
      providerRevision: options.providerRevision ?? PROVIDER_REVISION,
      kind,
    });
    this.capabilities = Object.freeze({
      revision: 1,
      isolation: { enforcement: "os" },
      filesystem: {
        enforcement: "os",
        effects: ["create", "read", "remove", "write"],
      },
      process: {
        oneShot: true,
        managed: true,
        cleanup: "durable_supervisor",
      },
      pty: { supported: options.childSupervisor.startTerminal !== undefined },
      network: { enforcement: networkEnforcement },
      secretProjection: { supported: false },
      artifactExport: { supported: true },
    } satisfies ExecutionCapabilitySnapshot);
  }

  resolveBinding(request: {
    readonly policy: ExecutionPolicySnapshot;
  }): ExecutionEnvironmentBinding {
    if (this.#closed) throw new ExecutionEnvironmentClosedError();
    return createExecutionEnvironmentBinding({
      descriptor: this.descriptor,
      capabilities: this.capabilities,
      policy: normalizeExecutionPolicy(request.policy),
    });
  }

  bind(request: BindExecutionScopeRequest): Promise<ExecutionScope> {
    if (this.#closed) {
      return Promise.reject(new ExecutionEnvironmentClosedError());
    }
    requireOpaqueId(request.scopeId, "scopeId");
    if (this.#scopeIds.has(request.scopeId)) {
      return Promise.reject(new Error("execution scopeId is already active"));
    }
    const policy = normalizeExecutionPolicy(request.policy);
    const binding = this.resolveBinding({ policy });
    this.#scopeIds.add(request.scopeId);
    const operation = this.#bindScope(request, policy, binding);
    this.#pendingBinds.add(operation);
    void operation
      .finally(() => this.#pendingBinds.delete(operation))
      .catch(() => {});
    return operation;
  }

  close(): Promise<void> {
    if (this.#closePromise !== undefined) return this.#closePromise;
    this.#closed = true;
    this.#closePromise = (async () => {
      await Promise.allSettled([...this.#pendingBinds]);
      const results = await Promise.allSettled(
        [...this.#scopes].map(async (scope) => await scope.close()),
      );
      const failure = results.find(
        (result): result is PromiseRejectedResult => result.status === "rejected",
      );
      if (failure !== undefined) throw failure.reason;
    })();
    return this.#closePromise;
  }

  async #bindScope(
    request: BindExecutionScopeRequest,
    policy: ExecutionPolicySnapshot,
    binding: ExecutionEnvironmentBinding,
  ): Promise<ExecutionScope> {
    let ownedTempDir: string | undefined;
    try {
      const roots = await canonicalRoots(request.fileSystemRoots);
      const previewSpec = projectHelperSandboxSpec({ policy, roots });
      if (previewSpec?.mode === "workspace_write") {
        const createdTemp = await mkdtemp(join(tmpdir(), "wanex-sandbox-tmp-"));
        ownedTempDir = await realpath(createdTemp);
      }
      const sandboxSpec =
        previewSpec === undefined
          ? undefined
          : ownedTempDir === undefined
            ? previewSpec
            : { ...previewSpec, tempDir: ownedTempDir };
      const delegate = this.#options.nativeEnvironmentFactory({
        environmentId: `${request.scopeId}.native`,
        providerRevision: "1",
        strategy: {
          kind: "supervised",
          childSupervisor: new HelperSandboxChildSupervisor({
            delegate: this.#options.childSupervisor,
            sandbox: sandboxSpec,
            platform: this.#targetPlatform,
          }),
        },
        ...(this.#options.launchEnvironmentOverrides === undefined
          ? {}
          : { launchEnvironmentOverrides: this.#options.launchEnvironmentOverrides }),
        managedProcess: true,
        ...nativeProcessOptions(this.#options),
      });
      const scope = await delegate.bind({
        ...request,
        policy: internalNativePolicy(policy),
        fileSystemRoots: roots,
      });
      let wrapped!: HelperSandboxExecutionScope;
      wrapped = new HelperSandboxExecutionScope({
        binding,
        delegate,
        scope,
        ownedTempDir,
        onClose: () => {
          this.#scopes.delete(wrapped);
          this.#scopeIds.delete(request.scopeId);
        },
      });
      if (this.#closed) {
        await wrapped.close();
        throw new ExecutionEnvironmentClosedError();
      }
      this.#scopes.add(wrapped);
      return wrapped;
    } catch (error) {
      this.#scopeIds.delete(request.scopeId);
      if (ownedTempDir !== undefined) {
        await rm(ownedTempDir, { recursive: true, force: true }).catch(() => {});
      }
      throw error;
    }
  }
}

export class LinuxSandboxExecutionEnvironment implements ExecutionEnvironment {
  readonly descriptor: ExecutionEnvironmentDescriptor;
  readonly capabilities: ExecutionCapabilitySnapshot;
  readonly #core: HelperSandboxEnvironmentCore;

  constructor(options: PlatformSandboxExecutionEnvironmentOptions) {
    this.#core = new HelperSandboxEnvironmentCore(
      options,
      "linux",
      LINUX_PROVIDER_ID,
      "linux-sandbox",
      "os",
    );
    this.descriptor = this.#core.descriptor;
    this.capabilities = this.#core.capabilities;
  }

  resolveBinding(request: {
    readonly policy: ExecutionPolicySnapshot;
  }): ExecutionEnvironmentBinding {
    return this.#core.resolveBinding(request);
  }

  bind(request: BindExecutionScopeRequest): Promise<ExecutionScope> {
    return this.#core.bind(request);
  }

  close(): Promise<void> {
    return this.#core.close();
  }
}

export class WindowsSandboxExecutionEnvironment implements ExecutionEnvironment {
  readonly descriptor: ExecutionEnvironmentDescriptor;
  readonly capabilities: ExecutionCapabilitySnapshot;
  readonly #core: HelperSandboxEnvironmentCore;

  constructor(options: PlatformSandboxExecutionEnvironmentOptions) {
    this.#core = new HelperSandboxEnvironmentCore(
      options,
      "win32",
      WINDOWS_PROVIDER_ID,
      "windows-sandbox",
      "none",
    );
    this.descriptor = this.#core.descriptor;
    this.capabilities = this.#core.capabilities;
  }

  resolveBinding(request: {
    readonly policy: ExecutionPolicySnapshot;
  }): ExecutionEnvironmentBinding {
    return this.#core.resolveBinding(request);
  }

  bind(request: BindExecutionScopeRequest): Promise<ExecutionScope> {
    return this.#core.bind(request);
  }

  close(): Promise<void> {
    return this.#core.close();
  }
}

/**
 * Selects the native OS-isolated execution environment for the current platform:
 * - macOS: Seatbelt (`sandbox-exec`)
 * - Linux: Landlock + Seccomp-BPF (`wanex-system-service --workspace-child`)
 * - Windows: Restricted Token + Low Integrity + ACL (`wanex-system-service --workspace-child`)
 */
export function createPlatformSandboxExecutionEnvironment(
  options: PlatformSandboxExecutionEnvironmentOptions,
): ExecutionEnvironment {
  const platform = options.platform ?? process.platform;
  if (platform === "darwin") {
    return new MacosSeatbeltExecutionEnvironment(options);
  }
  if (platform === "linux") {
    return new LinuxSandboxExecutionEnvironment(options);
  }
  if (platform === "win32") {
    return new WindowsSandboxExecutionEnvironment(options);
  }
  throw new UnsupportedExecutionCapabilityError("platform.sandbox");
}

class HelperSandboxExecutionScope implements ExecutionScope {
  readonly binding: ExecutionEnvironmentBinding;
  readonly fileSystem: ExecutionScope["fileSystem"];
  readonly process: ExecutionScope["process"];
  readonly terminal?: NonNullable<ExecutionScope["terminal"]>;
  readonly #delegate: ExecutionEnvironment;
  readonly #scope: ExecutionScope;
  readonly #ownedTempDir: string | undefined;
  readonly #onClose: () => void;
  #closePromise: Promise<void> | undefined;

  constructor(options: {
    readonly binding: ExecutionEnvironmentBinding;
    readonly delegate: ExecutionEnvironment;
    readonly scope: ExecutionScope;
    readonly ownedTempDir: string | undefined;
    readonly onClose: () => void;
  }) {
    this.binding = options.binding;
    this.fileSystem = options.scope.fileSystem;
    this.process = options.scope.process;
    if (options.scope.terminal !== undefined) {
      this.terminal = options.scope.terminal;
    }
    this.#delegate = options.delegate;
    this.#scope = options.scope;
    this.#ownedTempDir = options.ownedTempDir;
    this.#onClose = options.onClose;
  }

  close(): Promise<void> {
    if (this.#closePromise !== undefined) return this.#closePromise;
    this.#closePromise = (async () => {
      try {
        await this.#scope.close();
        await this.#delegate.close();
      } finally {
        if (this.#ownedTempDir !== undefined) {
          await rm(this.#ownedTempDir, { recursive: true, force: true }).catch(() => {});
        }
        this.#onClose();
      }
    })();
    return this.#closePromise;
  }
}

function internalNativePolicy(policy: ExecutionPolicySnapshot): ExecutionPolicySnapshot {
  return normalizeExecutionPolicy({
    ...policy,
    isolation: "none",
    network: "unrestricted",
    pty: policy.pty,
  });
}

async function canonicalRoots(
  roots: BindExecutionScopeRequest["fileSystemRoots"],
): Promise<readonly { readonly id: string; readonly path: string }[]> {
  return await Promise.all(
    roots.map(async (root) => {
      if (!isAbsolute(root.path) || root.path.includes("\0")) {
        throw new Error(`execution root path must be absolute: ${root.id}`);
      }
      return {
        id: root.id,
        path: await realpath(resolve(root.path)),
      };
    }),
  );
}

function nativeProcessOptions(
  options: PlatformSandboxExecutionEnvironmentOptions,
): Partial<NativeExecutionEnvironmentOptions> {
  return {
    ...(options.defaultOutputLimitBytes === undefined
      ? {}
      : { defaultOutputLimitBytes: options.defaultOutputLimitBytes }),
    ...(options.maxOutputLimitBytes === undefined
      ? {}
      : { maxOutputLimitBytes: options.maxOutputLimitBytes }),
    ...(options.maxStdinBytes === undefined ? {} : { maxStdinBytes: options.maxStdinBytes }),
    ...(options.terminationGraceMs === undefined
      ? {}
      : { terminationGraceMs: options.terminationGraceMs }),
    ...(options.cleanupTimeoutMs === undefined
      ? {}
      : { cleanupTimeoutMs: options.cleanupTimeoutMs }),
    ...(options.platform === undefined ? {} : { platform: options.platform }),
  };
}

function requireOpaqueId(value: string, label: string): void {
  if (!/^[A-Za-z0-9_.:-]{1,256}$/u.test(value)) {
    throw new Error(`execution ${label} is invalid`);
  }
}
