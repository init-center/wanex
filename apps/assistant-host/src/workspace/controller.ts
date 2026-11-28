import { registerConversationFolder } from "../directories/catalog.js";
import { createWorkspaceObservation, observedWorkspaceReview } from "./observations.js";
import { explicitSkillInstructions } from "../skills/explicit.js";
import { folderSkillId } from "../skills/library.js";
import { openChildWorkspace } from "./isolated-child.js";
import { realpath, stat } from "node:fs/promises";
import { isAbsolute, relative, resolve } from "node:path";
import type { CoreStore, ConfigEntryRecord } from "@wanex/storage";
import type { WorkspaceStore } from "@wanex/storage/workspace";
import type { SessionTurnExecutionBinding, ToolExecutionRecord } from "@wanex/protocol";
import {
  MacosSeatbeltExecutionEnvironment,
  NativeChildSupervisor,
  NativeExecutionEnvironment,
  createPlatformSandboxExecutionEnvironment,
  type ExecutionEnvironment,
  type ResolveSessionTurnAgentContextRequest,
  type ResolvedSessionTurnAgentContext,
} from "@wanex/runtime/execution";
import {
  discoverSkillSnapshot,
  SkillActivationTool,
  type PreparedAgentContext,
} from "@wanex/runtime/context";
import { ToolRegistry, type ToolPermissionPolicy } from "@wanex/runtime/tools";
import type { RuntimeHostToolApprovalContinuation } from "@wanex/runtime/host";
import { LocalToolPermissionPolicy } from "../provider/tool-permission.js";
import {
  condition,
  contains,
  digest,
  authorityRoots,
  json,
  normalizeRoots,
  opaque,
  putChecked,
  selectedContext,
} from "./store.js";
import {
  discoveryFileSystem,
  discoverRoot,
  generationCompiler,
  selectedSnapshots,
  withFileSystem,
} from "./context.js";
import {
  readOnlyPolicy,
  type WorkspaceControllerDependencies,
  type WorkspaceEnvironmentContext,
  type WorkspaceGeneration,
  type WorkspaceHostOptions,
  type WorkspaceHostPort,
} from "./model.js";
import { workspaceTools, WORKSPACE_READ_IMPLEMENTATION } from "./tools.js";
import { createWorkspaceReviewPort } from "./review.js";
import type { WorkspaceFolderPort, WorkspaceReviewPort } from "@wanex/assistant";
import { createWorkspaceFolderPort } from "./folders.js";
import { createWorkspaceAccessStore } from "./access.js";
import { WorkspaceAccessCoordinator } from "./access-coordinator.js";
import { createTaskDirectoryManager } from "./task-directory.js";
import { WorkspacePreviewManager } from "./previews/manager.js";
import { createWorkspacePermissions } from "./permissions.js";
import { createRetainedOperations } from "./retained-operations.js";

const MAX_GENERATION_BYTES = 524_288;

export interface WorkspaceController {
  readFolderSkills(
    paths?: readonly string[],
  ): Promise<readonly { path: string; snapshot: import("@wanex/runtime/context").SkillSnapshot }[]>;
  selectedSkillFolders(
    sessionId: string,
  ): Promise<{
    paths: readonly string[];
    conditions: readonly import("@wanex/protocol").SessionTurnAdmissionCondition[];
  }>;
  assertDetailRead(execution: ToolExecutionRecord): Promise<void>;
  assertDetailReads(executions: readonly ToolExecutionRecord[]): Promise<ReadonlySet<string>>;
  readonly port: WorkspaceHostPort;
  readonly review: WorkspaceReviewPort;
  readonly folders: WorkspaceFolderPort;
  readonly toolPermissionPolicy: ToolPermissionPolicy;
  readonly toolApprovalContinuation: RuntimeHostToolApprovalContinuation;
  resolve(
    request: ResolveSessionTurnAgentContextRequest,
    base?: PreparedAgentContext,
    admission?: {
      readonly allowSelectedFolderSkill?: boolean;
      readonly selectedSkill?: import("@wanex/assistant/skills").ComposerSkillRef;
      readonly allowFreshWorkspace: boolean;
      readonly isolatedWorkspace?: import("@wanex/protocol").AgentTaskWorkspaceBinding;
      readonly skillFilter?: (source: import("@wanex/runtime/context").SkillSource) => boolean;
      readonly skillConditions?: readonly import("@wanex/protocol").SessionTurnAdmissionCondition[];
    },
  ): Promise<
    | (ResolvedSessionTurnAgentContext & {
        readonly environmentContext: WorkspaceEnvironmentContext;
        readonly skillInstructions?: string;
      })
    | undefined
  >;
  reconcile(): Promise<void>;
  close(): Promise<void>;
}

export async function createWorkspaceController(
  storage: CoreStore,
  options: WorkspaceHostOptions,
  dependencies: WorkspaceControllerDependencies,
): Promise<WorkspaceController> {
  const hostId = opaque(options.hostId);
  if (
    options.worktreeDirectory !== undefined &&
    (!isAbsolute(options.worktreeDirectory) || options.worktreeDirectory.includes("\0"))
  ) {
    throw new Error("workspace worktree directory must be an absolute Host path");
  }
  const prefix = `assistant.workspace.${hostId}.`;
  const authorityKey = `${prefix}authority`;
  const environment = createExecutionEnvironment(
    hostId,
    dependencies.serviceBin,
    options.executionEnvironment,
  );
  const commandPrograms = normalizeCommandPrograms(options.commandPrograms);
  if (
    commandPrograms.length > 0 &&
    (environment.capabilities.isolation.enforcement !== "os" ||
      environment.capabilities.filesystem.enforcement !== "os")
  ) {
    await environment.close();
    throw new Error("workspace command execution requires an OS-isolated execution environment");
  }
  const previews = new WorkspacePreviewManager();
  const accessStore = createWorkspaceAccessStore(storage, { hostId });
  const permissions = await createWorkspacePermissions({
    storage,
    hostId,
    ...(options.fullAccessRoots === undefined ? {} : { fullAccessRoots: options.fullAccessRoots }),
    ...(options.permissionCeiling === undefined
      ? {}
      : { permissionCeiling: options.permissionCeiling }),
    filesystemEnforcement: "library_guard",
    ...(commandPrograms.length === 0
      ? {}
      : {
          commandExecution: "os" as const,
          commandNetworkEnforcement: environment.capabilities.network.enforcement,
        }),
  });
  const taskDirectory =
    options.taskDirectory === undefined
      ? undefined
      : createTaskDirectoryManager({
          storage,
          accessStore,
          hostId,
          directory: options.taskDirectory,
        });
  const accessCoordinator = new WorkspaceAccessCoordinator({
    hostId,
    storage,
    accessStore,
    basePolicy: new LocalToolPermissionPolicy(),
    permissions,
  });
  let closed = false;
  const pending = new Set<Promise<unknown>>();
  try {
    if ((await storage.getConfigEntry(authorityKey)) === null) {
      const roots = await normalizeRoots(options.initialRoots ?? []);
      for (const root of roots) await registerConversationFolder(storage, root);
      const initialized = await storage.compareAndApplyConfigMutations({
        conditions: [{ key: authorityKey, expectedRevision: null }],
        puts: [{ key: authorityKey, value: json({ roots }) }],
        deletes: [],
      });
      if (initialized.kind !== "applied" && (await storage.getConfigEntry(authorityKey)) === null) {
        throw new Error("workspace authority initialization failed");
      }
    }
  } catch (error) {
    await environment.close();
    throw error;
  }

  function active(): void {
    if (closed) throw new Error("workspace Host is closed");
  }
  async function track<T>(operation: () => Promise<T>): Promise<T> {
    active();
    const result = operation();
    pending.add(result);
    try {
      return await result;
    } finally {
      pending.delete(result);
    }
  }
  async function authority(): Promise<ConfigEntryRecord> {
    const entry = await storage.getConfigEntry(authorityKey);
    if (entry === null) throw new Error("workspace authority is missing");
    authorityRoots(entry);
    return entry;
  }
  const contextKey = (sessionId: string) => `${prefix}session.${digest(sessionId)}`;
  async function assertAuthority(generation: WorkspaceGeneration): Promise<void> {
    active();
    const current = await authority();
    if (
      current.revision !== generation.authority.revision ||
      digest(current.value) !== digest(generation.authority.value)
    ) {
      throw new Error("workspace authority changed or was revoked");
    }
    for (const { root } of generation.roots) {
      const canonical = await realpath(root.path);
      const value = await stat(canonical, { bigint: true });
      if (
        canonical !== root.path ||
        !value.isDirectory() ||
        String(value.dev) !== root.device ||
        String(value.ino) !== root.inode
      ) {
        throw new Error("workspace directory identity changed");
      }
    }
    if (generation.taskDirectory !== undefined) {
      if (taskDirectory === undefined) throw new Error("task directory capability is unavailable");
      await taskDirectory.assert(generation.taskDirectory);
    }
  }
  async function load(key: string): Promise<WorkspaceGeneration> {
    if (!key.startsWith(`${prefix}generation.`))
      throw new Error("workspace generation belongs to another Host");
    const record = await storage.getConfigEntry(key);
    if (
      record === null ||
      key !== `${prefix}generation.${digest(record.value)}` ||
      Buffer.byteLength(JSON.stringify(record.value)) > MAX_GENERATION_BYTES
    ) {
      throw new Error("workspace context generation is missing or corrupt");
    }
    const generation = record.value as unknown as WorkspaceGeneration;
    if (generation.permissions === undefined)
      throw new Error("workspace generation predates permission binding; start a new operation");
    opaque(generation.permissions.sessionId);
    if (generation.hostId !== hostId || generation.authority.key !== authorityKey)
      throw new Error("workspace generation Host mismatch");
    await assertAuthority(generation);
    return generation;
  }
  const port: WorkspaceHostPort = {
    async readAuthority() {
      return await track(async () => {
        const entry = await authority();
        return { revision: entry.revision, roots: authorityRoots(entry).map(projectRoot) };
      });
    },
    async setAuthority(request) {
      return await track(async () => {
        const roots = await normalizeRoots(request.roots);
        const entry = await putChecked(
          storage,
          authorityKey,
          json({ roots }),
          request.expectedRevision,
        );
        return { revision: entry.revision, roots: roots.map(projectRoot) };
      });
    },
    async readContext(sessionId) {
      return await track(async () => {
        const entry = await storage.getConfigEntry(contextKey(opaque(sessionId)));
        return {
          revision: entry?.revision ?? null,
          context: selectedContext(entry?.value ?? null),
        };
      });
    },
    async setContext(request) {
      return await track(async () => {
        const sessionId = opaque(request.sessionId);
        const session = await storage.getSession(sessionId);
        if (session === null || session.status !== "active")
          throw new Error("workspace Session is not active");
        const current = await authority();
        const roots = authorityRoots(current);
        const selection = selectedContext(json(request.context));
        if (selection.rootIds.some((id) => !roots.some((root) => root.id === id)))
          throw new Error("workspace selected root is not authorized");
        const cwd = selection.cwd === undefined ? undefined : await realpath(selection.cwd);
        if (
          cwd !== undefined &&
          (!roots.some((root) => contains(root.path, cwd)) || !(await stat(cwd)).isDirectory())
        ) {
          throw new Error("workspace cwd is not authorized");
        }
        const value = json({
          rootIds: [...selection.rootIds].sort(),
          ...(cwd === undefined ? {} : { cwd }),
        });
        const entry = await putChecked(
          storage,
          contextKey(sessionId),
          value,
          request.expectedRevision,
          [{ key: authorityKey, expectedRevision: current.revision }],
        );
        return { revision: entry.revision, context: selectedContext(entry.value) };
      });
    },
  };
  const transactionReview = createWorkspaceReviewPort({
    coreStore: storage,
    workspaceStore: dependencies.workspaceStore,
    ...(dependencies.delegationStore === undefined
      ? {}
      : { delegationStore: dependencies.delegationStore }),
    accessStore,
    requireGrant: (invocation, grantId, effects) =>
      accessCoordinator.requireGrant(invocation, grantId, effects),
    environment,
    previews,
    serviceBin: dependencies.serviceBin,
    loadGeneration: load,
    assertGeneration: assertAuthority,
    assertMutation: (execution) => accessCoordinator.assertMutation(execution),
    runMutation: (execution, action) => accessCoordinator.runMutation(execution, action),
  });
  async function assertDetailReads(
    executions: readonly ToolExecutionRecord[],
  ): Promise<ReadonlySet<string>> {
    return await track(async () => {
      const turns = new Map<string, Promise<WorkspaceGeneration>>();
      const grants = new Map<string, Promise<RootIdentityForRead>>();
      const admitted = new Set<string>();
      for (const execution of executions) {
        try {
          const turnKey = JSON.stringify([execution.sessionId, execution.turnId]);
          let pending = turns.get(turnKey);
          if (pending === undefined) {
            pending = (async () => {
              const turn = await storage.getSessionTurn(execution.turnId);
              if (turn === null || turn.sessionId !== execution.sessionId)
                throw new Error("operation Session mismatch");
              const key = generationKey(turn.executionBinding, prefix);
              if (key === undefined) throw new Error("operation has no Workspace binding");
              const generation = await load(key);
              const snapshots = await permissions.boundSnapshots(
                turn.executionBinding.admissionConditions,
                generation.permissions!,
              );
              if (!snapshots.some((item) => item.sessionId === execution.sessionId))
                throw new Error("workspace permission binding does not include this Session");
              await permissions.effectiveMany(execution.sessionId, snapshots);
              return generation;
            })();
            turns.set(turnKey, pending);
          }
          await pending;
          const input =
            execution.input !== null &&
            typeof execution.input === "object" &&
            !Array.isArray(execution.input)
              ? execution.input
              : {};
          const inputs =
            "files" in input && Array.isArray(input.files)
              ? input.files
              : "changes" in input && Array.isArray(input.changes)
                ? input.changes
                : [input];
          for (const item of inputs) {
            if (
              item === null ||
              typeof item !== "object" ||
              Array.isArray(item) ||
              !("grantId" in item) ||
              typeof item.grantId !== "string"
            )
              continue;
            const key = JSON.stringify([
              execution.principalId,
              execution.sessionId,
              execution.turnId,
              item.grantId,
            ]);
            let grant = grants.get(key);
            if (grant === undefined) {
              grant = accessCoordinator.requireGrant(execution, item.grantId, ["read"]);
              grants.set(key, grant);
            }
            await grant;
          }
          admitted.add(execution.id);
        } catch {
          /* A denied entry must not hide other authorized entries. */
        }
      }
      return admitted;
    });
  }
  const review = observedWorkspaceReview(transactionReview, {
    storage,
    loadGeneration: load,
    assertGeneration: assertAuthority,
    assertReads: assertDetailReads,
    requireGrant: (subject, grantId, effects) =>
      accessCoordinator.requireGrant(subject, grantId, effects),
  });
  type RootIdentityForRead = Awaited<ReturnType<typeof accessCoordinator.requireGrant>>;
  return {
    port,
    review,
    async assertDetailRead(execution) {
      if (!(await assertDetailReads([execution])).has(execution.id))
        throw new Error("operation access is unavailable");
    },
    assertDetailReads,
    folders: createWorkspaceFolderPort({
      storage,
      accessStore,
      permissions,
      ...(taskDirectory === undefined ? {} : { isOwnedGrant: taskDirectory.ownsGrant }),
      runApproval: (request, action) => accessCoordinator.runApproval(request, action),
      ...(options.selectDirectory === undefined
        ? {}
        : { selectDirectory: options.selectDirectory }),
    }),
    toolPermissionPolicy: accessCoordinator.policy,
    toolApprovalContinuation: accessCoordinator.continuation,
    reconcile: async () => await track(() => accessCoordinator.reconcile()),
    async readFolderSkills(paths) {
      return track(async () => {
        const current = await authority();
        const grants = (await accessStore.listGrants({ state: "active" })).filter(
          (grant) =>
            grant.requestId === undefined &&
            !taskDirectory?.ownsGrant(grant) &&
            grant.effects.includes("read") &&
            (grant.expiresAt === undefined || grant.expiresAt > Date.now()),
        );
        const roots = [...authorityRoots(current), ...grants.map((grant) => grant.root)].filter(
          (root) => !paths || paths.includes(root.path),
        );
        const seen = new Set<string>();
        return withFileSystem(environment, roots, async (fs) => {
          const found = [];
          for (const root of roots) {
            if (seen.has(root.path)) continue;
            seen.add(root.path);
            const snapshot = await discoverSkillSnapshot({
              cwd: root.path,
              projectRoot: root.path,
              trust: { projectSkills: "trusted" },
              fs: discoveryFileSystem(fs),
            });
            if (!snapshot.complete) throw new Error("Folder Skills are unavailable");
            found.push({ path: root.path, snapshot });
          }
          active();
          if (digest((await authority()).value) !== digest(current.value))
            throw new Error("Folder authority changed");
          const latest = await accessStore.listGrants({ state: "active" });
          if (
            grants.some(
              (grant) =>
                !latest.some(
                  (next) =>
                    next.id === grant.id &&
                    digest(next) === digest(grant) &&
                    (next.expiresAt === undefined || next.expiresAt > Date.now()),
                ),
            )
          )
            throw new Error("Folder grant changed");
          return found;
        });
      });
    },
    async selectedSkillFolders(sessionId) {
      return track(async () => {
        const current = await authority(),
          key = contextKey(opaque(sessionId));
        const selected = await storage.getConfigEntry(key),
          selection = selectedContext(selected?.value ?? null);
        const roots = authorityRoots(current);
        if (selection.rootIds.some((id) => !roots.some((root) => root.id === id)))
          throw new Error("Workspace selection changed");
        return {
          paths: roots
            .filter((root) => selection.rootIds.includes(root.id))
            .map((root) => root.path),
          conditions: [condition(authorityKey, current), condition(key, selected)],
        };
      });
    },
    async resolve(request, base, admission) {
      return await track(async () => {
        const prior =
          request.phase === "admission" ? await storage.getSessionTurn(request.turnId) : null;
        const bound = request.executionBinding ?? prior?.executionBinding;
        if (
          bound === undefined &&
          request.origin !== undefined &&
          request.origin.kind !== "interactive" &&
          admission?.allowFreshWorkspace !== true
        )
          return undefined;
        let key = bound === undefined ? undefined : generationKey(bound, prefix);
        if (bound !== undefined && key === undefined) {
          // A deployment gaining file capability cannot silently add it to old or inherited work.
          return undefined;
        }
        let generation: WorkspaceGeneration;
        if (key !== undefined) {
          generation = await load(key);
        } else {
          const current = await authority();
          const selectedKey = contextKey(request.sessionId);
          const selected = await storage.getConfigEntry(selectedKey);
          let selection = selectedContext(selected?.value ?? null);
          const admittedPermissions = await permissions.snapshot(request.sessionId);
          const roots = authorityRoots(current);
          if (selection.rootIds.some((id) => !roots.some((root) => root.id === id)))
            throw new Error("workspace selection no longer authorized");
          const owned =
            selection.cwd === undefined &&
            selection.rootIds.length === 0 &&
            taskDirectory !== undefined
              ? await permissions.run(request.sessionId, () =>
                  taskDirectory.prepare(request.sessionId),
                )
              : undefined;
          if (owned !== undefined) {
            if (
              roots.some(
                (root) =>
                  contains(root.path, owned.root.path) || contains(owned.root.path, root.path),
              )
            )
              throw new Error("task directory overlaps Host authority");
            selection = { rootIds: [owned.root.id], cwd: owned.root.path };
          }
          const contextRoots = [...roots, ...(owned === undefined ? [] : [owned.root])];
          const discovered = await withFileSystem(environment, contextRoots, async (fs) => {
            const entries = [];
            for (const root of contextRoots) {
              const entry = await discoverRoot(
                root,
                fs,
                selection.cwd !== undefined && contains(root.path, selection.cwd)
                  ? selection.cwd
                  : root.path,
              );
              entries.push({
                ...entry,
                skills: {
                  ...entry.skills,
                  sources: entry.skills.sources
                    .map((source) => ({ ...source, id: folderSkillId(source.directory) }))
                    .filter((source) => admission?.skillFilter?.(source) !== false),
                },
              });
            }
            return entries;
          });
          generation = {
            hostId,
            authority: current,
            selection,
            permissions: admittedPermissions.snapshot,
            ...(owned === undefined ? {} : { taskDirectory: owned }),
            ...(options.worktreeDirectory === undefined
              ? {}
              : { worktreeDirectory: resolve(options.worktreeDirectory) }),
            conditions: [
              ...(admission?.skillConditions ?? []),
              condition(authorityKey, current),
              condition(selectedKey, selected),
              admittedPermissions.condition,
              ...(owned === undefined ? [] : [owned.condition]),
            ],
            roots: discovered,
            ...selectedSnapshots(discovered, selection.rootIds, base),
          };
          const value = json(generation);
          if (Buffer.byteLength(JSON.stringify(value)) > MAX_GENERATION_BYTES)
            throw new Error("workspace context generation exceeds 512 KiB");
          key = `${prefix}generation.${digest(value)}`;
          const saved = await storage.compareAndApplyConfigMutations({
            conditions: [{ key, expectedRevision: null }],
            puts: [{ key, value }],
            deletes: [],
          });
          if (saved.kind !== "applied") await load(key);
          await assertAuthority(generation);
        }
        const generationRecord = await storage.getConfigEntry(key);
        if (generationRecord === null) throw new Error("workspace generation disappeared");
        if (bound !== undefined && request.phase !== "inheritance") {
          const snapshots = await permissions.boundSnapshots(
            bound.admissionConditions,
            generation.permissions!,
          );
          if (!snapshots.some((item) => item.sessionId === request.sessionId))
            throw new Error("workspace permission binding does not include this Session");
        }
        const executingTurn =
          request.phase === "execution"
            ? ((
                await storage.readSessionTurnQueue({
                  sessionId: request.sessionId,
                  lookupTurnId: request.turnId,
                })
              ).lookup?.input ?? null)
            : null;
        const observation =
          executingTurn !== null &&
          request.phase === "execution" &&
          admission?.isolatedWorkspace === undefined &&
          generation.permissions?.preset !== "read_only"
            ? createWorkspaceObservation({
                storage,
                environment,
                generation,
                generationKey: key,
                subject: {
                  sessionId: request.sessionId,
                  turnId: request.turnId,
                  principalId: executingTurn.principalId,
                },
                assertAuthority: () => assertAuthority(generation),
                requireGrant: (subject, grantId, effects) =>
                  accessCoordinator.requireGrant(subject, grantId, effects),
              })
            : undefined;
        await observation?.start();
        const tools = workspaceTools({
          ...(observation === undefined ? {} : { observeRoot: observation.ensure }),
          generation,
          generationKey: key,
          includeFileTool: (name) => bound === undefined || hasWorkspaceTool(bound, name),
          environment,
          serviceBin: dependencies.serviceBin,
          workspaceStore: dependencies.workspaceStore,
          ...(dependencies.taskProfilePolicy === undefined
            ? {}
            : { taskProfilePolicy: dependencies.taskProfilePolicy }),
          previews,
          accessStore,
          accessCoordinator,
          ...(commandPrograms.length === 0 ? {} : { commandPrograms }),
          ...(taskDirectory === undefined ? {} : { isOwnedGrant: taskDirectory.ownsGrant }),
          assertAuthority: () => assertAuthority(generation),
          ...(dependencies.createMutationTools === undefined
            ? {}
            : {
                mutationTools: dependencies.createMutationTools({
                  coreStore: storage,
                  generation,
                  generationKey: key,
                  environment,
                  serviceBin: dependencies.serviceBin,
                  workspaceStore: dependencies.workspaceStore,
                  ...(dependencies.taskProfilePolicy === undefined
                    ? {}
                    : { taskProfilePolicy: dependencies.taskProfilePolicy }),
                  previews,
                  accessStore,
                  accessCoordinator,
                  assertAuthority: () => assertAuthority(generation),
                }),
              }),
        });
        const retainedOperations = createRetainedOperations({
          storage,
          workspaceStore: dependencies.workspaceStore,
          review,
          generation,
          generationKey: key,
          subject: request,
          requireGrant: (subject, grantId, effects) =>
            accessCoordinator.requireGrant(subject, grantId, effects),
          assertReads: assertDetailReads,
          assertAuthority: () => assertAuthority(generation),
        });
        tools.register(retainedOperations.tool);
        // Global skills remain available; project skills use an explicitly root-scoped tool.
        const globalSkills = {
          ...generation.skills,
          sources: generation.skills.sources.filter((source) => source.scope === "global"),
        };
        if (globalSkills.sources.length > 0)
          tools.register(new SkillActivationTool({ snapshot: globalSkills }));
        for (const descriptor of base?.tools?.list() ?? []) {
          if (descriptor.name === "activate_skill") continue;
          const tool = base?.tools?.get(descriptor.name);
          if (tool !== undefined) tools.register(tool);
        }
        const conditions =
          request.phase === "inheritance"
            ? [
                ...generation.conditions.filter((item) => item.key === authorityKey),
                ...(await permissions.inherit(
                  request.sessionId,
                  bound?.admissionConditions,
                  generation.permissions!,
                )),
              ]
            : (bound?.admissionConditions?.filter((item) => item.key !== key) ??
              generation.conditions);
        const workspaceRoots =
          environment.capabilities.isolation.enforcement !== "os" ||
          generation.permissions?.preset === "read_only" ||
          generation.worktreeDirectory === undefined
            ? []
            : generation.roots
                .filter(({ root }) =>
                  ["read", "write", "create", "remove"].every((effect) =>
                    root.effects.includes(effect as (typeof root.effects)[number]),
                  ),
                )
                .map(({ root }) => ({
                  workspaceId: `${key}:${root.id}`,
                  rootIdentity: {
                    hostId,
                    generationKey: key,
                    rootId: root.id,
                    device: root.device,
                    inode: root.inode,
                  },
                }));
        const selection = admission?.selectedSkill;
        let skillInstructions: string | undefined;
        if (selection) {
          const folder = generation.roots.find(
            (entry) =>
              generation.selection.rootIds.includes(entry.root.id) &&
              entry.skills.sources.some((source) => source.id === selection.id),
          );
          if (folder && admission?.allowSelectedFolderSkill === false)
            throw new Error("The selected skill requires folder read access");
          skillInstructions = folder
            ? await withFileSystem(environment, [folder.root], (fs) =>
                explicitSkillInstructions(
                  selection,
                  folder.skills.sources,
                  discoveryFileSystem(fs),
                ),
              )
            : await explicitSkillInstructions(selection, globalSkills.sources);
          await assertAuthority(generation);
        }
        const isolated =
          admission?.isolatedWorkspace === undefined || request.phase !== "execution"
            ? undefined
            : await openChildWorkspace(
                {
                  coreStore: storage,
                  generation,
                  generationKey: key,
                  environment,
                  serviceBin: dependencies.serviceBin,
                  workspaceStore: dependencies.workspaceStore,
                  taskProfilePolicy: dependencies.taskProfilePolicy,
                  previews,
                  accessStore,
                  accessCoordinator,
                  assertAuthority: () => assertAuthority(generation),
                },
                admission.isolatedWorkspace,
                request,
                tools,
                commandPrograms,
              );
        return {
          ...(isolated !== undefined
            ? { executionResource: isolated.executionResource }
            : observation === undefined
              ? {}
              : { executionResource: observation }),
          workspaceRoots:
            admission?.isolatedWorkspace === undefined
              ? workspaceRoots
              : workspaceRoots.filter(
                  (root) => root.workspaceId === admission.isolatedWorkspace!.workspaceId,
                ),
          ...(skillInstructions === undefined ? {} : { skillInstructions }),
          environmentContext: {
            ...(admission?.isolatedWorkspace === undefined
              ? {}
              : { isolation: "git_worktree" as const }),
            hostId: generation.hostId,
            ...(generation.taskDirectory === undefined
              ? {}
              : {
                  defaultWorkspace: {
                    rootId: generation.taskDirectory.root.id,
                    kind: "session_owned" as const,
                  },
                }),
            cwd:
              admission?.isolatedWorkspace === undefined
                ? selectedWorkingDirectory(generation)
                : { rootId: admission.isolatedWorkspace.rootIdentity.rootId, relativePath: "." },
            roots: generation.roots
              .filter(
                ({ root }) =>
                  admission?.isolatedWorkspace === undefined ||
                  root.id === admission.isolatedWorkspace.rootIdentity.rootId,
              )
              .map(({ root }) => ({
                rootId: root.id,
                effects:
                  generation.permissions?.preset === "read_only"
                    ? (["read"] as const)
                    : root.effects,
              })),
            ...(generation.permissions === undefined
              ? {}
              : {
                  permissions: {
                    preset: generation.permissions.preset,
                    network: generation.permissions.network,
                    reviewer: "user" as const,
                    filesystemEnforcement: "library_guard",
                    execution: permissions.execution(generation.permissions.preset),
                  },
                }),
          },
          context: {
            ...base,
            tools: isolated?.tools ?? tools,
            instructionSnapshot: generation.instructions,
            skillSnapshot: generation.skills,
            contextCompiler: generationCompiler(
              generation,
              storage,
              () => assertAuthority(generation),
              retainedOperations.context,
            ),
          },
          executionEnvironment: environment.resolveBinding({
            policy: readOnlyPolicy(generation.roots.map((entry) => entry.root)),
          }),
          admissionConditions: [...conditions, condition(key, generationRecord)],
        };
      });
    },
    async close() {
      closed = true;
      await Promise.allSettled([...pending]);
      await previews.close();
      await environment.close();
    },
  };
}

function createExecutionEnvironment(
  hostId: string,
  serviceBin: string,
  selection: WorkspaceHostOptions["executionEnvironment"],
): ExecutionEnvironment {
  if (selection === "platform-sandbox") {
    return createPlatformSandboxExecutionEnvironment({
      environmentId: `workspace:${hostId}:sandbox`,
      childSupervisor: new NativeChildSupervisor({ serviceBin }),
      nativeEnvironmentFactory: (options) => new NativeExecutionEnvironment(options),
    });
  }
  if (selection === "macos-seatbelt") {
    if (process.platform !== "darwin")
      throw new Error("macOS Seatbelt execution is unavailable on this Host");
    return new MacosSeatbeltExecutionEnvironment({
      environmentId: `workspace:${hostId}:seatbelt`,
      childSupervisor: new NativeChildSupervisor({ serviceBin }),
      nativeEnvironmentFactory: (options) => new NativeExecutionEnvironment(options),
    });
  }
  return new NativeExecutionEnvironment({
    environmentId: `workspace:${hostId}`,
    managedProcess: true,
    strategy: {
      kind: "supervised",
      childSupervisor: new NativeChildSupervisor({ serviceBin }),
    },
  });
}

function normalizeCommandPrograms(programs: readonly string[] | undefined): readonly string[] {
  const normalized = [...new Set(programs ?? [])].sort();
  for (const program of normalized) {
    if (!/^[A-Za-z0-9_.-]{1,64}$/u.test(program))
      throw new Error(`workspace command program alias is invalid: ${program}`);
  }
  return normalized;
}

function selectedWorkingDirectory(
  generation: WorkspaceGeneration,
): WorkspaceEnvironmentContext["cwd"] {
  const cwd = generation.selection.cwd;
  if (cwd === undefined) return null;
  const entry = generation.roots.find(({ root }) => contains(root.path, cwd));
  if (entry === undefined) throw new Error("workspace cwd is not authorized");
  return { rootId: entry.root.id, relativePath: relative(entry.root.path, cwd) || "." };
}

function projectRoot(root: import("./model.js").RootIdentity): import("./model.js").WorkspaceRoot {
  return root.effects.length === 1 && root.effects[0] === "read"
    ? { id: root.id, path: root.path }
    : { id: root.id, path: root.path, effects: root.effects };
}

function generationKey(binding: SessionTurnExecutionBinding, prefix: string): string | undefined {
  const snapshot = binding.toolSnapshot as
    | { tools?: readonly { runtimeBinding?: { implementationId?: string } }[] }
    | undefined;
  if (
    !snapshot?.tools?.some(
      (tool) => tool.runtimeBinding?.implementationId === WORKSPACE_READ_IMPLEMENTATION,
    )
  )
    return undefined;
  const references =
    binding.admissionConditions?.filter((item) => item.key.startsWith(`${prefix}generation.`)) ??
    [];
  if (references.length !== 1)
    throw new Error("workspace binding has no unique generation reference");
  return references[0]!.key;
}

function hasWorkspaceTool(binding: SessionTurnExecutionBinding, name: string): boolean {
  const snapshot = binding.toolSnapshot as
    | { tools?: readonly { descriptor?: { name?: string } }[] }
    | undefined;
  return snapshot?.tools?.some((tool) => tool.descriptor?.name === name) === true;
}
