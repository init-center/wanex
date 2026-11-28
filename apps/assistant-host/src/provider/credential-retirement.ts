import type {
  LocalConfigurationCondition,
  LocalConfigurationPort,
  LocalConfigurationPut,
} from "../model.js";
import type { SecretStorePort } from "@wanex/runtime/secrets";

type ConfigurationEntry = NonNullable<
  Awaited<ReturnType<LocalConfigurationPort["getConfigEntry"]>>
>;

const MAX_RETIREMENT_COUNT = 1_024;
const MAX_REFERENCE_BYTES = 2_048;

export interface DurableCredentialRetirementSnapshot {
  readonly entry: ConfigurationEntry | null;
  readonly refs: readonly string[];
}

export interface DurableCredentialRetirement {
  read(): Promise<DurableCredentialRetirementSnapshot>;
  addRef(
    snapshot: DurableCredentialRetirementSnapshot,
    ref: string | undefined,
  ): readonly string[];
  apply(
    snapshot: DurableCredentialRetirementSnapshot,
    refs: readonly string[],
  ): Promise<DurableCredentialRetirementSnapshot>;
  condition(
    snapshot: DurableCredentialRetirementSnapshot,
  ): readonly LocalConfigurationCondition[];
  puts(refs: readonly string[]): readonly LocalConfigurationPut[];
  deletes(refs: readonly string[]): readonly string[];
  retire(ref: string | undefined): Promise<void>;
  reconcile(): Promise<boolean>;
}

export class DurableCredentialRetirementConflictError extends Error {
  readonly code = "credential_retirement_conflict" as const;

  constructor(message = "credential retirement changed while updating") {
    super(message);
    this.name = "DurableCredentialRetirementConflictError";
  }
}

export interface DurableCredentialRetirementOptions {
  readonly configKey: string;
  readonly recordKind: string;
  readonly label: string;
  readonly configuration: Pick<
    LocalConfigurationPort,
    "getConfigEntry" | "compareAndApplyConfigMutations"
  >;
  readonly credentialStore: Pick<SecretStorePort, "delete">;
  readonly ownsCredentialRef: (ref: string) => boolean;
  readonly readLiveCredentialRefs: () => Promise<ReadonlySet<string>>;
  readonly createConflictError?: () => Error;
  readonly isConflictError?: (error: unknown) => boolean;
}

export function createDurableCredentialRetirement(
  options: DurableCredentialRetirementOptions,
): DurableCredentialRetirement {
  const makeConflict = (): Error =>
    options.createConflictError?.() ??
    new DurableCredentialRetirementConflictError(
      `${options.label} credential retirement changed while updating`,
    );
  const isConflict = (error: unknown): boolean =>
    options.isConflictError?.(error) ??
    error instanceof DurableCredentialRetirementConflictError;

  const retirement: DurableCredentialRetirement = {
    read,
    addRef,
    apply,
    condition,
    puts,
    deletes,
    retire,
    reconcile,
  };
  return Object.freeze(retirement);

  async function read(): Promise<DurableCredentialRetirementSnapshot> {
    const entry = await options.configuration.getConfigEntry(options.configKey);
    return {
      entry,
      refs: entry === null ? [] : parseRecord(entry.value, options.recordKind, options.label).refs,
    };
  }

  function addRef(
    snapshot: DurableCredentialRetirementSnapshot,
    ref: string | undefined,
  ): readonly string[] {
    if (ref === undefined) return snapshot.refs;
    assertOwned(ref);
    const refs = [...new Set([...snapshot.refs, ref])].sort();
    if (refs.length > MAX_RETIREMENT_COUNT) {
      throw new Error(`${options.label} credential retirement backlog is full`);
    }
    return refs;
  }

  async function apply(
    snapshot: DurableCredentialRetirementSnapshot,
    refs: readonly string[],
  ): Promise<DurableCredentialRetirementSnapshot> {
    const result = await options.configuration.compareAndApplyConfigMutations({
      conditions: condition(snapshot),
      puts: puts(refs),
      deletes: deletes(refs),
    });
    if (result.kind === "conflict") {
      throw makeConflict();
    }
    if (refs.length === 0) {
      return { entry: null, refs: [] };
    }
    const entry = result.entries.find(
      (candidate) => candidate.key === options.configKey,
    );
    if (entry === undefined) {
      throw new Error(
        `${options.label} credential retirement write did not return its entry`,
      );
    }
    return { entry, refs: [...refs] };
  }

  function condition(
    snapshot: DurableCredentialRetirementSnapshot,
  ): readonly LocalConfigurationCondition[] {
    return [
      {
        key: options.configKey,
        expectedRevision: snapshot.entry?.revision ?? null,
      },
    ];
  }

  function puts(refs: readonly string[]): readonly LocalConfigurationPut[] {
    return refs.length === 0
      ? []
      : [
          {
            key: options.configKey,
            value: {
              kind: options.recordKind,
              refs: [...refs],
            },
          },
        ];
  }

  function deletes(refs: readonly string[]): readonly string[] {
    return refs.length === 0 ? [options.configKey] : [];
  }

  async function retire(ref: string | undefined): Promise<void> {
    if (ref === undefined || !options.ownsCredentialRef(ref)) return;
    for (let attempt = 0; attempt < 3; attempt += 1) {
      const snapshot = await read();
      const next = addRef(snapshot, ref);
      try {
        await apply(snapshot, next);
        break;
      } catch (error) {
        if (!isConflict(error) || attempt === 2) break;
      }
    }
    await reconcile().catch(() => {});
  }

  async function reconcile(): Promise<boolean> {
    for (let attempt = 0; attempt < 3; attempt += 1) {
      const snapshot = await read();
      if (snapshot.entry === null) return false;
      const liveRefs = await options.readLiveCredentialRefs();
      const retained: string[] = [];
      for (const ref of snapshot.refs) {
        assertOwned(ref);
        if (liveRefs.has(ref)) continue;
        try {
          await options.credentialStore.delete(ref);
        } catch {
          retained.push(ref);
        }
      }
      try {
        await apply(snapshot, retained);
        return retained.length > 0;
      } catch (error) {
        if (!isConflict(error)) {
          throw error;
        }
      }
    }
    throw makeConflict();
  }

  function assertOwned(ref: string): void {
    if (!options.ownsCredentialRef(ref)) {
      throw new Error(`${options.label} credential reference is not owned`);
    }
  }
}

function parseRecord(
  value: unknown,
  recordKind: string,
  label: string,
): { readonly refs: readonly string[] } {
  if (typeof value !== "object" || value === null || Array.isArray(value)) {
    throw new Error(`${label} credential retirement record is invalid`);
  }
  const record = value as { readonly kind?: unknown; readonly refs?: unknown };
  if (
    record.kind !== recordKind ||
    !Array.isArray(record.refs) ||
    record.refs.length === 0 ||
    record.refs.length > MAX_RETIREMENT_COUNT ||
    !record.refs.every(
      (ref) =>
        typeof ref === "string" &&
        ref.length > 0 &&
        Buffer.byteLength(ref, "utf8") <= MAX_REFERENCE_BYTES,
    )
  ) {
    throw new Error(`${label} credential retirement record is invalid`);
  }
  const refs = record.refs as string[];
  if (
    new Set(refs).size !== refs.length ||
    [...refs].sort().some((ref, index) => ref !== refs[index])
  ) {
    throw new Error(`${label} credential retirement record is not canonical`);
  }
  return { refs };
}
