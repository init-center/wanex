import { mkdtemp, realpath } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type {
  ExecutionCapabilitySnapshot,
  ExecutionEnvironmentBinding,
  ExecutionEnvironmentDescriptor,
  ExecutionPolicySnapshot,
} from "@wanex/protocol";
import { DelegatedSandboxEnvironment } from "./delegated-sandbox.js";
import { UnsupportedExecutionCapabilityError } from "./errors.js";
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

function createHelperSandboxCore(
  options: PlatformSandboxExecutionEnvironmentOptions,
  targetPlatform: "linux" | "win32",
  providerId: string,
  kind: string,
  networkEnforcement: "os" | "none",
): DelegatedSandboxEnvironment {
  return new DelegatedSandboxEnvironment(options, {
    expectedPlatform: targetPlatform,
    unsupportedCapability: `${targetPlatform}.sandbox`,
    providerId,
    defaultProviderRevision: PROVIDER_REVISION,
    kind,
    networkEnforcement,
    rootPathErrorLabel: "execution root path",
    prepareChildSupervisor: async ({ policy, roots }) => {
      let ownedTempDir: string | undefined;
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
      return {
        ...(ownedTempDir === undefined ? {} : { ownedTempDir }),
        childSupervisor: new HelperSandboxChildSupervisor({
          delegate: options.childSupervisor,
          sandbox: sandboxSpec,
          platform: targetPlatform,
        }),
      };
    },
  });
}

export class LinuxSandboxExecutionEnvironment implements ExecutionEnvironment {
  readonly descriptor: ExecutionEnvironmentDescriptor;
  readonly capabilities: ExecutionCapabilitySnapshot;
  readonly #core: DelegatedSandboxEnvironment;

  constructor(options: PlatformSandboxExecutionEnvironmentOptions) {
    this.#core = createHelperSandboxCore(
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
  readonly #core: DelegatedSandboxEnvironment;

  constructor(options: PlatformSandboxExecutionEnvironmentOptions) {
    this.#core = createHelperSandboxCore(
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
