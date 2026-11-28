import {
  createDurableCredentialRetirement,
  type DurableCredentialRetirement,
  type DurableCredentialRetirementSnapshot,
  type LocalConfigurationPort,
} from "@wanex/assistant-host";
import type { SecretStorePort } from "@wanex/runtime/secrets";

const RETIREMENT_KIND = "wanex.desktop.server-credential-retirement" as const;

export const DESKTOP_SERVER_CREDENTIAL_RETIREMENT_KEY =
  "wanex.desktop.server-credential-retirement" as const;

export type DesktopServerCredentialRetirementSnapshot =
  DurableCredentialRetirementSnapshot;

export type DesktopServerCredentialRetirement = Omit<
  DurableCredentialRetirement,
  "retire"
>;

export class DesktopServerCredentialRetirementConflictError extends Error {
  readonly code = "desktop_server_credential_retirement_conflict" as const;

  constructor() {
    super("server credential retirement changed while updating");
    this.name = "DesktopServerCredentialRetirementConflictError";
  }
}

export function createDesktopServerCredentialRetirement(options: {
  readonly configuration: LocalConfigurationPort;
  readonly credentialStore: Pick<SecretStorePort, "delete">;
  readonly ownsCredentialRef: (ref: string) => boolean;
  readonly readLiveCredentialRefs: () => Promise<ReadonlySet<string>>;
}): DesktopServerCredentialRetirement {
  return createDurableCredentialRetirement({
    configKey: DESKTOP_SERVER_CREDENTIAL_RETIREMENT_KEY,
    recordKind: RETIREMENT_KIND,
    label: "server",
    configuration: options.configuration,
    credentialStore: options.credentialStore,
    ownsCredentialRef: options.ownsCredentialRef,
    readLiveCredentialRefs: options.readLiveCredentialRefs,
    createConflictError: () => new DesktopServerCredentialRetirementConflictError(),
    isConflictError: (error) =>
      error instanceof DesktopServerCredentialRetirementConflictError,
  });
}
