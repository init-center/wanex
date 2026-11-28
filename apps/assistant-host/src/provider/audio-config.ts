import { randomUUID } from "node:crypto";
import type { JsonValue } from "@wanex/protocol";
import type { SecretStorePort } from "@wanex/runtime/secrets";
import type { CoreStore } from "@wanex/storage";
import { urlOrigin } from "./audio-http.js";
import {
  createDurableCredentialRetirement,
  type DurableCredentialRetirement,
} from "./credential-retirement.js";

type AudioConfigStore = Pick<
  CoreStore,
  "compareAndApplyConfigMutations" | "getConfigEntry"
>;

export interface AudioCredentialMutationInput {
  readonly rawCredential: string | undefined;
  readonly clearCredential: boolean | undefined;
  readonly previousBaseUrl: string | undefined;
  readonly previousSecretRef: string | undefined;
  readonly nextBaseUrl: string;
  readonly credentialStore: Pick<SecretStorePort, "put"> | undefined;
  readonly createCredentialRef: ((id: string) => string) | undefined;
  readonly unavailableMessage: string;
  readonly createError: (statusCode: number, message: string) => Error;
}

export interface AudioCredentialMutationResult {
  readonly nextSecretRef: string | undefined;
  readonly refToDelete: string | undefined;
  readonly newlyCreatedRef: string | undefined;
}

export async function resolveAudioCredentialMutation(
  input: AudioCredentialMutationInput,
): Promise<AudioCredentialMutationResult> {
  const rawCredential = input.rawCredential?.trim();
  if (input.clearCredential === true) {
    return {
      nextSecretRef: undefined,
      refToDelete: input.previousSecretRef,
      newlyCreatedRef: undefined,
    };
  }
  if (rawCredential !== undefined && rawCredential.length > 0) {
    if (rawCredential.length > 16_384 || /[^\x20-\x7e]/.test(rawCredential)) {
      throw input.createError(400, "API key contains unsupported characters.");
    }
    if (
      input.credentialStore === undefined ||
      input.createCredentialRef === undefined
    ) {
      throw input.createError(400, input.unavailableMessage);
    }
    const newlyCreatedRef = input.createCredentialRef(randomUUID());
    await input.credentialStore.put({ ref: newlyCreatedRef, value: rawCredential });
    return {
      nextSecretRef: newlyCreatedRef,
      refToDelete: input.previousSecretRef,
      newlyCreatedRef,
    };
  }
  if (
    input.previousSecretRef !== undefined &&
    urlOrigin(input.previousBaseUrl) === urlOrigin(input.nextBaseUrl)
  ) {
    return {
      nextSecretRef: input.previousSecretRef,
      refToDelete: undefined,
      newlyCreatedRef: undefined,
    };
  }
  if (input.previousSecretRef !== undefined) {
    // Host/origin changed without supplying a new key: never carry credentials across origins.
    return {
      nextSecretRef: undefined,
      refToDelete: input.previousSecretRef,
      newlyCreatedRef: undefined,
    };
  }
  return {
    nextSecretRef: undefined,
    refToDelete: undefined,
    newlyCreatedRef: undefined,
  };
}

export function createAudioCredentialRetirement(options: {
  readonly configKey: string;
  readonly label: string;
  readonly storage: AudioConfigStore | undefined;
  readonly credentialStore: Pick<SecretStorePort, "delete"> | undefined;
  readonly readLiveRef: () => Promise<string | undefined>;
}): DurableCredentialRetirement | undefined {
  if (options.storage === undefined || options.credentialStore === undefined) {
    return undefined;
  }
  const retirementKey = `${options.configKey}.credential_retirement`;
  return createDurableCredentialRetirement({
    configKey: retirementKey,
    recordKind: `wanex.${retirementKey}`,
    label: options.label,
    configuration: options.storage,
    credentialStore: options.credentialStore,
    ownsCredentialRef: (ref) => ref.length > 0,
    readLiveCredentialRefs: async () => {
      const live = await options.readLiveRef();
      return live === undefined ? new Set() : new Set([live]);
    },
  });
}

export async function persistAudioConfigWithCas(options: {
  readonly storage: AudioConfigStore;
  readonly configKey: string;
  readonly expectedRevision: number | null;
  readonly persisted: JsonValue;
  readonly nextSecretRef: string | undefined;
  readonly refToDelete: string | undefined;
  readonly newlyCreatedRef: string | undefined;
  readonly credentialStore: Pick<SecretStorePort, "delete"> | undefined;
  readonly retirement: DurableCredentialRetirement | undefined;
  readonly conflictMessage: string;
  readonly createError: (statusCode: number, message: string) => Error;
}): Promise<void> {
  const toRetire =
    options.refToDelete !== undefined && options.refToDelete !== options.nextSecretRef
      ? options.refToDelete
      : undefined;
  const retirementSnapshot =
    toRetire !== undefined && options.retirement !== undefined
      ? await options.retirement.read()
      : undefined;
  const nextRetiredRefs =
    retirementSnapshot !== undefined && options.retirement !== undefined
      ? options.retirement.addRef(retirementSnapshot, toRetire)
      : undefined;

  const applied = await options.storage.compareAndApplyConfigMutations({
    conditions: [
      { key: options.configKey, expectedRevision: options.expectedRevision },
      ...(retirementSnapshot !== undefined && options.retirement !== undefined
        ? options.retirement.condition(retirementSnapshot)
        : []),
    ],
    puts: [
      { key: options.configKey, value: options.persisted },
      ...(nextRetiredRefs !== undefined && options.retirement !== undefined
        ? options.retirement.puts(nextRetiredRefs)
        : []),
    ],
    deletes:
      nextRetiredRefs !== undefined && options.retirement !== undefined
        ? [...options.retirement.deletes(nextRetiredRefs)]
        : [],
  });
  if (applied.kind !== "applied") {
    if (options.newlyCreatedRef !== undefined) {
      if (options.retirement !== undefined) {
        await options.retirement.retire(options.newlyCreatedRef);
      } else {
        await options.credentialStore?.delete(options.newlyCreatedRef).catch(() => {});
      }
    }
    throw options.createError(409, options.conflictMessage);
  }
  if (toRetire !== undefined) {
    if (options.retirement !== undefined) {
      await options.retirement.reconcile().catch(() => {});
    } else {
      await options.credentialStore?.delete(toRetire).catch(() => {});
    }
  }
}
