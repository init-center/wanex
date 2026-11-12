import { createHash } from "node:crypto";
import { basename } from "node:path";
import type { CoreStore } from "@wanex/storage";
import type { ExecutionEnvironment } from "@wanex/runtime/execution";
import type { ToolInvocation } from "@wanex/runtime/tools";
import type { WorkspaceChangeReadModel, WorkspaceChangeSummary, WorkspaceReviewPort } from "@wanex/assistant";
import { captureWorkspaceInventory, compareWorkspaceInventories, type WorkspaceInventory } from "@wanex/workspace/observations";
import type { WorkspaceAccessCoordinator } from "./access-coordinator.js";
import { readOnlyPolicy, type RootIdentity, type WorkspaceGeneration } from "./model.js";
import { digest, json } from "./store.js";

type Subject = Pick<ToolInvocation, "sessionId" | "turnId" | "principalId">;
type Snapshot = { readonly resourceId: string; readonly sha256: string; readonly size: number };
interface Record {
  readonly version: 1;
  readonly ownerAttempt: string;
  readonly subject: Subject;
  readonly generationKey: string;
  readonly root: RootIdentity;
  readonly grantId?: string;
  readonly before: Snapshot;
  readonly after?: Snapshot;
  readonly summary?: { readonly files: readonly { readonly path: string; readonly kind: "create" | "update" | "delete" }[]; readonly totalFileCount: number; readonly partial: boolean };
  readonly createdAt: number;
  readonly partial?: boolean;
}
interface Options {
  readonly storage: CoreStore;
  readonly environment: ExecutionEnvironment;
  readonly generation: WorkspaceGeneration;
  readonly generationKey: string;
  readonly subject: Subject;
  readonly assertAuthority: () => Promise<void>;
  readonly requireGrant: WorkspaceAccessCoordinator["requireGrant"];
}
const prefix = (subject: Pick<Subject, "sessionId" | "turnId">) => `assistant.workspace.observations.${digest([subject.sessionId, subject.turnId])}.`;
const recordKey = (subject: Subject, root: RootIdentity) => `${prefix(subject)}${digest([root.path, root.device, root.inode])}`;
const unavailable = () => new Error("Workspace observation is no longer available");

/** One owner per execution attempt; durable baseline is shared by all attempts of the same Turn. */
export function createWorkspaceObservation(options: Options) {
  const entries = new Map<string, Record>();
  let ownerAttempt: string | undefined;
  async function assertOwner() {
    const turn = await options.storage.getSessionTurn(options.subject.turnId);
    if (!ownerAttempt || turn?.sessionId !== options.subject.sessionId || turn.currentAttemptId !== ownerAttempt) throw unavailable();
  }
  const pending = new Map<string, Promise<void>>();
  async function assertRoot(record: Pick<Record, "root" | "grantId" | "subject">) {
    await options.assertAuthority();
    if (record.grantId) {
      const current = await options.requireGrant(record.subject, record.grantId, ["read"]);
      if (digest(current) !== digest(record.root)) throw unavailable();
    }
  }
  async function capture(root: RootIdentity, previous?: WorkspaceInventory) {
    const policy = readOnlyPolicy([root]);
    const scope = await options.environment.bind({
      scopeId: `observation_${digest([options.subject.turnId, root.id])}`,
      policy: { ...policy, filesystem: { ...policy.filesystem, maxDirectoryEntries: 4096 }, network: options.environment.capabilities.network.enforcement === "os" ? "denied" : "unrestricted", process: { ...policy.process, oneShot: true } },
      fileSystemRoots: [root],
    });
    try {
      const actual = await scope.fileSystem.metadata(root.path);
      if (actual?.device !== root.device || actual.inode !== root.inode) throw unavailable();
      return await captureWorkspaceInventory({ root: root.path, fileSystem: scope.fileSystem, process: scope.process,
        ...(previous === undefined ? {} : { previousPaths: previous.files.map(file => file.path) }) });
    } finally { await scope.close(); }
  }
  async function ensure(root: RootIdentity, grantId?: string) {
    const key = recordKey(options.subject, root);
    if (entries.has(key)) return;
    let work = pending.get(key);
    if (!work) {
      work = (async () => {
        await assertOwner();
        const old = await options.storage.getConfigEntry(key);
        if (old) {
          const value = old.value as unknown as Record;
          if (value.version !== 1 || value.subject.sessionId !== options.subject.sessionId || value.subject.turnId !== options.subject.turnId || value.generationKey !== options.generationKey || digest(value.root) !== digest(root)) throw unavailable();
          await assertRoot(value);
          const claimed = { ...value, ownerAttempt: ownerAttempt! };
          const result = await options.storage.compareAndApplyConfigMutations({ conditions: [{ key, expectedRevision: old.revision }], puts: [{ key, value: json(claimed) }], deletes: [] });
          if (result.kind !== "applied") throw unavailable();
          entries.set(key, claimed);
          return;
        }
        await assertRoot({ root, subject: options.subject, ...(grantId === undefined ? {} : { grantId }) });
        const inventory = await capture(root).catch((): WorkspaceInventory => ({ files: [], source: "directory", partial: true, enumerationComplete: false }));
        await options.assertAuthority();
        const before = await saveSnapshot(options.storage, inventory);
        const value: Record = { version: 1, ownerAttempt: ownerAttempt!, subject: options.subject, generationKey: options.generationKey, root, before, createdAt: Date.now(), ...(grantId === undefined ? {} : { grantId }) };
        await assertOwner();
        const result = await options.storage.compareAndApplyConfigMutations({ conditions: [{ key, expectedRevision: null }], puts: [{ key, value: json(value) }], deletes: [] });
        if (result.kind !== "applied") throw unavailable();
        entries.set(key, value);
      })();
      pending.set(key, work);
    }
    await work;
  }
  return {
    async start() {
      ownerAttempt = (await options.storage.getSessionTurn(options.subject.turnId))?.currentAttemptId;
      await assertOwner();
      for (const entry of await options.storage.listConfigEntries({ prefix: prefix(options.subject), limit: 64 })) {
        const record = entry.value as unknown as Record;
        if (record.version === 1 && record.generationKey === options.generationKey && record.subject.sessionId === options.subject.sessionId && record.subject.turnId === options.subject.turnId) {
          try { await ensure(record.root, record.grantId); } catch { /* Revoked roots stay unavailable. */ }
        }
      }
      // No scan in composition/admission; caller invokes only for an executing Turn.
      for (const { root } of options.generation.roots) {
        if (!root.effects.some(effect => effect !== "read")) continue;
        await ensure(root);
      }
    },
    ensure,
    async complete() {
      await Promise.allSettled(pending.values());
      for (const [key, record] of entries) {
        const entry = await options.storage.getConfigEntry(key);
        if (!entry || (entry.value as unknown as Record).ownerAttempt !== ownerAttempt) continue;
        try { await assertOwner(); } catch { continue; }
        try {
          await assertRoot(record);
          const before = await readSnapshot(options.storage, record.before);
          const inventory = await capture(record.root, before);
          await assertRoot(record);
          const differences = compareWorkspaceInventories(before, inventory);
          const summary = { files: differences.slice(0, 16).map(({ path, kind }) => ({ path, kind })), totalFileCount: differences.length, partial: before.partial || inventory.partial };
          const after = await saveSnapshot(options.storage, inventory);
          await assertOwner();
          await options.storage.compareAndApplyConfigMutations({ conditions: [{ key, expectedRevision: entry.revision }], puts: [{ key, value: json({ ...record, after, summary }) }], deletes: [] });
        } catch {
          // Observation is not an execution/rollback gate. Preserve known evidence and mark the gap.
          await options.storage.compareAndApplyConfigMutations({ conditions: [{ key, expectedRevision: entry.revision }], puts: [{ key, value: json({ ...record, partial: true }) }], deletes: [] });
        }
      }
    },
  };
}

export function observedWorkspaceReview(base: WorkspaceReviewPort, options: {
  readonly storage: CoreStore;
  readonly loadGeneration: (key: string) => Promise<WorkspaceGeneration>;
  readonly assertGeneration: (generation: WorkspaceGeneration) => Promise<void>;
  readonly assertReads: (executions: readonly import("@wanex/protocol").ToolExecutionRecord[]) => Promise<ReadonlySet<string>>;
  readonly requireGrant: WorkspaceAccessCoordinator["requireGrant"];
}): WorkspaceReviewPort {
  async function resolve(sessionId: string, key: string, details = true): Promise<WorkspaceChangeReadModel> {
    const entry = await options.storage.getConfigEntry(key);
    const record = entry?.value as unknown as Record | undefined;
    if (!record || record.version !== 1 || record.subject.sessionId !== sessionId || key !== recordKey(record.subject, record.root)) throw unavailable();
    const turn = await options.storage.getSessionTurn(record.subject.turnId);
    if (!turn || turn.sessionId !== sessionId || !turn.executionBinding.admissionConditions?.some(condition => condition.key === record.generationKey)) throw unavailable();
    const generation = await options.loadGeneration(record.generationKey);
    await options.assertGeneration(generation);
    const executions = await options.storage.listToolExecutions({ turnId: turn.id });
    if (!(await options.assertReads(executions)).size) throw unavailable();
    const root = record.grantId
      ? await options.requireGrant(record.subject, record.grantId, ["read"])
      : generation.roots.find(item => item.root.id === record.root.id)?.root;
    if (!root || digest(root) !== digest(record.root)) throw unavailable();
    const header = { kind: "assistant.workspace-change" as const, changeRef: `wco_${key}`, changeKind: "observed" as const, status: "observed" as const, actions: [], available: true,
      groupRef: createHash("sha256").update(JSON.stringify([sessionId, turn.id, root.path, root.device, root.inode])).digest("hex"),
      createdAt: record.createdAt, folder: basename(root.path),
    };
    if (!details && record.summary) return { ...header, files: record.summary.files, totalFileCount: record.summary.totalFileCount, observationPartial: record.partial === true || record.summary.partial };
    const before = await readSnapshot(options.storage, record.before);
    const after = record.after ? await readSnapshot(options.storage, record.after) : undefined;
    const changes = after ? compareWorkspaceInventories(before, after) : [];
    let remaining = 256 * 1024;
    const preview = (file: WorkspaceInventory["files"][number] | undefined) => {
      if (!file) return undefined;
      const text = file.text;
      if (text === undefined || Buffer.byteLength(text) > remaining) return { truncated: true };
      remaining -= Buffer.byteLength(text);
      return { text, truncated: false };
    };
    const files = changes.slice(0, 256).map(change => ({ path: change.path, kind: change.kind,
      ...(change.before === undefined ? {} : { before: preview(change.before)! }), ...(change.after === undefined ? {} : { after: preview(change.after)! }) }));
    return { ...header, totalFileCount: changes.length, files,
      observationPartial: record.partial === true || before.partial || after === undefined || after.partial,
    };
  }
  return {
    ...base,
    async listChanges(request) {
      const result = [...await base.listChanges(request)];
      const seen = new Set<string>();
      for (const call of request.toolCalls.slice(0, 64)) {
        if (seen.has(call.turnId)) continue;
        const execution = await options.storage.getToolExecutionByCall({ turnId: call.turnId, sourceMessageId: call.sourceMessageId, toolCallId: call.toolCallId });
        if (!execution || execution.sessionId !== request.sessionId || execution.toolName !== call.toolName) continue;
        seen.add(call.turnId);
        const records = await options.storage.listConfigEntries({ prefix: prefix(execution), limit: 64 });
        const changes: WorkspaceChangeSummary[] = [];
        for (const entry of records) {
          const record = entry.value as unknown as Record;
          if (!record.after && !record.partial) continue;
          try {
            const detail = await resolve(request.sessionId, entry.key, false);
            if (detail.totalFileCount || detail.observationPartial || result.some(item => item.changes.some(change => change.changeKind === "direct" && change.groupRef === detail.groupRef))) changes.push({ ...detail, files: detail.files.slice(0, 16).map(({ path, kind }) => ({ path, kind })) });
          } catch { /* Revoked evidence is not disclosed. Exact transactions keep their own availability. */ }
        }
        if (changes.length) result.push({ key: call.key, changes });
      }
      return result;
    },
    async readChange(request) {
      if (!request.changeRef.startsWith("wco_")) return base.readChange(request);
      return resolve(request.sessionId, request.changeRef.slice(4));
    },
    // Mutation routes retain the exact transaction reference parser; wco_ is never accepted.
  };
}
async function saveSnapshot(storage: CoreStore, inventory: WorkspaceInventory): Promise<Snapshot> {
  const resource = await storage.ingestResource({ content: Buffer.from(JSON.stringify(inventory)), kind: "artifact", origin: "system", mediaType: "application/json" });
  return { resourceId: resource.id, sha256: resource.sha256, size: resource.sizeBytes };
}
async function readSnapshot(storage: CoreStore, snapshot: Snapshot): Promise<WorkspaceInventory> {
  if (snapshot.size > 8 * 1024 * 1024) throw unavailable();
  const chunks: Uint8Array[] = [];
  for (let offset = 0; offset < snapshot.size;) {
    const chunk = await storage.readResourceContent({ resourceId: snapshot.resourceId, expectedSha256: snapshot.sha256, offset, limit: Math.min(256 * 1024, snapshot.size - offset) });
    if (!chunk || chunk.content.length === 0 || chunk.totalSizeBytes !== snapshot.size) throw unavailable();
    chunks.push(chunk.content); offset += chunk.content.length;
  }
  const bytes = Buffer.concat(chunks);
  if (createHash("sha256").update(bytes).digest("hex") !== snapshot.sha256) throw unavailable();
  return JSON.parse(bytes.toString("utf8")) as WorkspaceInventory;
}
