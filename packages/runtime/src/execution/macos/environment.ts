import { accessSync, constants } from "node:fs";
import { mkdtemp, realpath } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type {
  ExecutionCapabilitySnapshot,
  ExecutionEnvironmentBinding,
  ExecutionEnvironmentDescriptor,
  ExecutionPolicySnapshot,
} from "@wanex/protocol";
import { DelegatedSandboxEnvironment } from "../delegated-sandbox.js";
import { UnsupportedExecutionCapabilityError } from "../errors.js";
import type {
  BindExecutionScopeRequest,
  ExecutionEnvironment,
  ExecutionScope,
  NativeExecutionEnvironmentOptions,
} from "../types.js";
import type { ChildSupervisor } from "../supervisor-types.js";
import { MacosSeatbeltChildSupervisor } from "./supervisor.js";

const PROVIDER_ID = "wanex.execution.macos-seatbelt";
const PROVIDER_REVISION = "3";
const SEATBELT_EXECUTABLE = "/usr/bin/sandbox-exec";

export interface MacosSeatbeltExecutionEnvironmentOptions {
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

export class MacosSeatbeltExecutionEnvironment implements ExecutionEnvironment {
  readonly descriptor: ExecutionEnvironmentDescriptor;
  readonly capabilities: ExecutionCapabilitySnapshot;
  readonly #core: DelegatedSandboxEnvironment;

  constructor(options: MacosSeatbeltExecutionEnvironmentOptions) {
    this.#core = new DelegatedSandboxEnvironment(options, {
      expectedPlatform: "darwin",
      unsupportedCapability: "macos.seatbelt",
      providerId: PROVIDER_ID,
      defaultProviderRevision: PROVIDER_REVISION,
      kind: "macos-seatbelt",
      networkEnforcement: "os",
      rootPathErrorLabel: "execution filesystem root",
      assertAvailable: () => {
        try {
          accessSync(SEATBELT_EXECUTABLE, constants.X_OK);
        } catch {
          throw new UnsupportedExecutionCapabilityError("macos.seatbelt");
        }
      },
      prepareChildSupervisor: async ({ policy, roots }) => {
        let ownedTempDir: string | undefined;
        const needsWritableTemp = policy.filesystem.roots.some((root) =>
          root.effects.some(
            (effect) =>
              effect === "write" || effect === "create" || effect === "remove",
          ),
        );
        if (needsWritableTemp) {
          const createdTemp = await mkdtemp(join(tmpdir(), "wanex-seatbelt-tmp-"));
          ownedTempDir = await realpath(createdTemp);
        }
        return {
          ...(ownedTempDir === undefined ? {} : { ownedTempDir }),
          childSupervisor: new MacosSeatbeltChildSupervisor({
            delegate: options.childSupervisor,
            policy,
            roots,
            ...(ownedTempDir === undefined ? {} : { tempDir: ownedTempDir }),
          }),
        };
      },
    });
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
