import { presentWorkspaceFiles, readDeliveredFile } from "./present-files.js";
import { modelChangeSet, modelChangeOperation } from "./change-evidence.js";
import { basename, dirname, isAbsolute, relative, resolve, sep } from "node:path";
import { WorkspaceReadImageTool } from "@wanex/workspace/tools/image";
import { WorkspaceReadTextTool } from "@wanex/workspace/tools/read";
import {
  ExactWorkspaceProgramPolicy,
  WorkspaceExecTool,
  type WorkspaceProgramPolicy,
} from "@wanex/workspace/tools";
import type { WorkspaceStore } from "@wanex/storage/workspace";
import { SkillActivationTool } from "@wanex/runtime/context";
import type { ExecutionEnvironment } from "@wanex/runtime/execution";
import {
  ToolRegistry,
  createToolRuntimeBinding,
  jsonToolResultContent,
  type ToolDefinition,
  type ToolInvocation,
} from "@wanex/runtime/tools";
import type { JsonValue } from "@wanex/protocol";
import { discoveryFileSystem, scopedWorkspaceReadContext, withFileSystem } from "./context.js";
import { contains } from "./store.js";
import type { WorkspaceGeneration } from "./model.js";
import { requiredWorkspaceString, workspaceInput } from "./input.js";
import { workspaceActivity } from "./activity.js";
import {
  searchDirectory,
  searchWorkspace,
  WORKSPACE_FIND,
  WORKSPACE_SEARCH,
  workspaceSearchImplementations,
  type WorkspaceSearchTool,
} from "./search.js";
import {
  readWorkspaceDocument,
  WORKSPACE_DOCUMENT,
  WORKSPACE_DOCUMENT_IMPLEMENTATION,
} from "./document.js";
import {
  WORKSPACE_ACCESS_IMPLEMENTATION,
  WORKSPACE_ACCESS_TOOL,
  WorkspaceAccessCoordinator,
  parseWorkspaceAccessRequestInput,
  workspaceAccessRequestId,
} from "./access-coordinator.js";
import type { WorkspaceAccessStore, WorkspaceAccessGrantRecord } from "./access.js";

export const WORKSPACE_READ_IMPLEMENTATION = "wanex.assistant.workspace.read";
export const WORKSPACE_READ_IMAGE_IMPLEMENTATION = "wanex.assistant.workspace.read-image";
export const WORKSPACE_LIST_FOLDERS_TOOL = "workspace_list_folders";

export function workspaceTools(options: {
  readonly observeRoot?: (
    root: import("./model.js").RootIdentity,
    grantId?: string,
  ) => Promise<void>;
  readonly generation: WorkspaceGeneration;
  readonly generationKey: string;
  readonly environment: ExecutionEnvironment;
  readonly serviceBin: string;
  readonly workspaceStore: WorkspaceStore;
  readonly taskProfilePolicy?: import("./model.js").WorkspaceControllerDependencies["taskProfilePolicy"];
  readonly previews?: import("./previews/manager.js").WorkspacePreviewManager;
  readonly accessStore: WorkspaceAccessStore;
  readonly accessCoordinator: WorkspaceAccessCoordinator;
  readonly commandPrograms?: readonly string[];
  readonly assertAuthority: () => Promise<void>;
  readonly mutationTools?: readonly ToolDefinition[];
  readonly includeFileTool?: (name: WorkspaceSearchTool | typeof WORKSPACE_DOCUMENT) => boolean;
  readonly isOwnedGrant?: (grant: WorkspaceAccessGrantRecord) => boolean;
}): ToolRegistry {
  const { generation, generationKey, environment, assertAuthority } = options;
  const registry = new ToolRegistry();
  const common = {
    risk: "read_only",
    idempotent: true,
    concurrency: "parallel_safe",
    resultMode: "immediate",
  } as const;
  const commandPrograms = [...new Set(options.commandPrograms ?? [])].sort();
  const exactCommandPolicy =
    commandPrograms.length === 0
      ? undefined
      : new ExactWorkspaceProgramPolicy(
          Object.fromEntries(commandPrograms.map((program) => [program, program])),
        );
  async function run<T>(
    invocation: ToolInvocation,
    action: (fs: import("@wanex/runtime/execution").ExecutionFileSystem) => Promise<T>,
    extraRoots: readonly import("./model.js").RootIdentity[] = [],
  ) {
    if (invocation.signal?.aborted) throw new Error("workspace operation cancelled");
    await assertAuthority();
    const roots = [...generation.roots.map((entry) => entry.root), ...extraRoots];
    const result = await withFileSystem(environment, roots, action);
    await assertAuthority();
    if (invocation.signal?.aborted) throw new Error("workspace operation cancelled");
    return result;
  }
  async function resolveTarget(
    input: Record<string, JsonValue>,
    fs: import("@wanex/runtime/execution").ExecutionFileSystem,
    dynamicRoot?: import("./model.js").RootIdentity,
  ) {
    const path = requiredWorkspaceString(input, "path");
    const rootId =
      input.rootId === undefined ? undefined : requiredWorkspaceString(input, "rootId");
    if (rootId !== undefined && input.grantId !== undefined)
      throw new Error("workspace path accepts rootId or grantId, not both");
    const explicit =
      rootId === undefined ? undefined : generation.roots.find((entry) => entry.root.id === rootId);
    if (rootId !== undefined && explicit === undefined)
      throw new Error("workspace root is not authorized");
    const selected = dynamicRoot ?? explicit?.root;
    const cwd = selected?.path ?? generation.selection.cwd;
    if (!isAbsolute(path) && cwd === undefined)
      throw new Error("workspace relative path is ambiguous; provide an absolute path or rootId");
    const canonical = await fs.canonicalize(resolve(cwd ?? path, path));
    const selectedEntry =
      selected === undefined
        ? generation.roots.find(({ root }) => contains(root.path, canonical))
        : undefined;
    const entry = selectedEntry?.root ?? selected;
    if (entry === undefined || !contains(entry.path, canonical))
      throw new Error("workspace path is not authorized");
    return { canonical, entry, selectedEntry };
  }
  async function absoluteReadRoot(invocation: ToolInvocation, input: Record<string, JsonValue>) {
    if (input.rootId !== undefined || input.grantId !== undefined) return undefined;
    const path = requiredWorkspaceString(input, "path");
    if (!isAbsolute(path)) return undefined;
    const canonical = await withFileSystem(
      environment,
      generation.roots.map((entry) => entry.root),
      (fs) => fs.canonicalize(path),
    ).catch(() => undefined);
    if (
      canonical !== undefined &&
      generation.roots.some(({ root }) => contains(root.path, canonical))
    )
      return undefined;
    const root = await options.accessCoordinator.readRootForPath(invocation, path);
    if (root === undefined) {
      throw new Error(
        "workspace path is outside the current access grants; request its directory with workspace_request_access before retrying",
      );
    }
    return root;
  }
  registry.register({
    risk: "mutating",
    effectScope: "authorization",
    idempotent: true,
    concurrency: "exclusive",
    resultMode: "immediate",
    name: WORKSPACE_ACCESS_TOOL,
    description:
      "Request explicit, scoped access to a workspace directory and its descendants before reading or modifying it. The path must be an absolute directory, never a file; for a file, request its containing directory. Editing approvals include read, write, create and remove for atomic file saving and cleanup; these effects are shown to the user before approval.",
    inputSchema: {
      type: "object",
      properties: {
        path: { type: "string", minLength: 1, maxLength: 4096 },
        effects: {
          type: "array",
          minItems: 1,
          maxItems: 4,
          items: { type: "string", enum: ["read", "write", "create", "remove"] },
        },
        scope: { type: "string", enum: ["turn", "session"] },
        reason: { type: "string", minLength: 1, maxLength: 4096 },
      },
      required: ["path", "effects"],
      additionalProperties: false,
    },
    runtimeBinding: createToolRuntimeBinding({
      implementationId: WORKSPACE_ACCESS_IMPLEMENTATION,
      implementationRevision: "2",
      configuration: { hostId: options.accessCoordinator.hostId },
    }),
    async invoke(invocation) {
      const input = parseWorkspaceAccessRequestInput(invocation.input);
      const requestId = workspaceAccessRequestId({
        hostId: generation.hostId,
        sessionId: invocation.sessionId,
        turnId: invocation.turnId,
        inputId: invocation.inputId,
        toolCallId: invocation.toolCallId,
        input,
      });
      const request = await options.accessStore.getRequest(requestId);
      if (request === null) throw new Error("workspace access request is missing");
      if (request.state !== "approved" || request.grantId === undefined) {
        throw new Error(`workspace access request is ${request.state}`);
      }
      const root = await options.accessCoordinator.requireGrant(
        invocation,
        request.grantId,
        input.effects,
      );
      const grant = await options.accessStore.getGrant(request.grantId);
      if (grant === null) throw new Error("workspace access grant is missing");
      const authorization =
        request.decision?.reason === "automatic full access inside the Host ceiling"
          ? "automatic_full_access"
          : request.decision?.reason === "existing exact directory authority"
            ? "existing_grant"
            : "user_approval";
      return {
        outcome: "succeeded",
        toolCallId: invocation.toolCallId,
        content: jsonToolResultContent({
          grantId: request.grantId,
          rootId: root.id,
          effects: root.effects,
          scope: grant.scope,
          authorization,
        }),
      };
    },
  } satisfies ToolDefinition);
  registry.register({
    ...common,
    name: WORKSPACE_LIST_FOLDERS_TOOL,
    description:
      "List folders the user added to this conversation. Each folder has a grantId; pass it with a relative path to the read and change tools. Call this when the user refers to a folder they added.",
    inputSchema: { type: "object", properties: {}, additionalProperties: false },
    runtimeBinding: createToolRuntimeBinding({
      implementationId: "wanex.assistant.workspace.folders",
      implementationRevision: "1",
      configuration: { hostId: options.accessCoordinator.hostId },
    }),
    async invoke(invocation) {
      const grants = await options.accessStore.listGrants({
        sessionId: invocation.sessionId,
        state: "active",
      });
      const folders = grants
        .filter(
          (grant) =>
            !options.isOwnedGrant?.(grant) &&
            grant.scope === "session" &&
            (grant.expiresAt === undefined || grant.expiresAt > Date.now()),
        )
        .sort((left, right) => left.createdAt - right.createdAt)
        .map((grant) => ({
          grantId: grant.id,
          name: basename(grant.root.path) || grant.root.path,
          access: grant.effects.some((effect) => effect !== "read") ? "read_write" : "read",
        }));
      return {
        outcome: "succeeded",
        toolCallId: invocation.toolCallId,
        content: jsonToolResultContent({ folders }),
      };
    },
  } satisfies ToolDefinition);
  registry.register({
    ...common,
    name: "workspace_present_files",
    description:
      "Deliver existing files to the user as named, immutable file cards. Call after creating or finishing requested documents, including files written by commands. Pass paths, not file contents. Present only final deliverables, not intermediate scripts or raw data unless requested. Up to 8 files, 4 MiB each and 16 MiB total. Does not modify the original files.",
    inputSchema: {
      type: "object",
      properties: {
        files: {
          type: "array",
          minItems: 1,
          maxItems: 8,
          items: {
            type: "object",
            properties: {
              path: { type: "string", minLength: 1, maxLength: 4096 },
              rootId: { type: "string", minLength: 1, maxLength: 128 },
              grantId: { type: "string", minLength: 1, maxLength: 128 },
              expectedSha256: { type: "string", pattern: "^[a-f0-9]{64}$" },
            },
            required: ["path"],
            additionalProperties: false,
          },
        },
      },
      required: ["files"],
      additionalProperties: false,
    },
    runtimeBinding: createToolRuntimeBinding({
      implementationId: "wanex.assistant.workspace.present-files",
      implementationRevision: "1",
      configuration: { generationKey },
    }),
    async invoke(invocation) {
      if (invocation.signal?.aborted) throw new Error("workspace operation cancelled");
      await assertAuthority();
      const grantIds = new Set<string>();
      return await presentWorkspaceFiles(
        invocation,
        async (target) => {
          if (invocation.signal?.aborted) throw new Error("workspace operation cancelled");
          const dynamicRoot =
            target.grantId === undefined
              ? undefined
              : await options.accessCoordinator.requireGrant(
                  invocation,
                  requiredWorkspaceString(target, "grantId"),
                  ["read"],
                );
          if (typeof target.grantId === "string") grantIds.add(target.grantId);
          const extraRoot = dynamicRoot ?? (await absoluteReadRoot(invocation, target));
          const roots =
            extraRoot === undefined
              ? generation.roots.map((entry) => entry.root)
              : [...generation.roots.map((entry) => entry.root), extraRoot];
          return await withFileSystem(environment, roots, async (fs) => {
            const { canonical } = await resolveTarget(target, fs, extraRoot);
            return {
              canonical,
              file: await readDeliveredFile(fs, canonical, target.expectedSha256),
            };
          });
        },
        async () => {
          await assertAuthority();
          for (const grantId of grantIds)
            await options.accessCoordinator.requireGrant(invocation, grantId, ["read"]);
        },
      );
    },
  } satisfies ToolDefinition);
  registry.register({
    ...common,
    name: "workspace_list_directory",
    description:
      "List names and kinds in an authorized directory without changing files. Use path '.' for the selected cwd, or pass rootId/grantId. A defaultWorkspace is already prepared by the Host and needs no folder setup confirmation. Returns at most 256 entries with explicit truncation.",
    inputSchema: {
      type: "object",
      properties: {
        path: { type: "string", minLength: 1, maxLength: 4096 },
        rootId: { type: "string", minLength: 1, maxLength: 128 },
        grantId: { type: "string", minLength: 1, maxLength: 128 },
      },
      required: ["path"],
      additionalProperties: false,
    },
    runtimeBinding: createToolRuntimeBinding({
      implementationId: "wanex.assistant.workspace.list-directory",
      implementationRevision: "1",
      configuration: { generationKey },
    }),
    async invoke(invocation) {
      const input = workspaceInput(invocation.input);
      const dynamicRoot =
        input.grantId === undefined
          ? undefined
          : await options.accessCoordinator.requireGrant(
              invocation,
              requiredWorkspaceString(input, "grantId"),
              ["read"],
            );
      const inheritedRoot = await absoluteReadRoot(invocation, input);
      const extraRoot = dynamicRoot ?? inheritedRoot;
      return await run(
        invocation,
        async (fs) => {
          const { canonical } = await resolveTarget(input, fs, extraRoot);
          const entries = (await fs.list(canonical))
            .filter(
              (entry) =>
                canonical !== generation.taskDirectory?.root.path ||
                entry.name !== ".wanex-task-owner",
            )
            .sort((a, b) => a.name.localeCompare(b.name));
          return {
            outcome: "succeeded",
            toolCallId: invocation.toolCallId,
            content: jsonToolResultContent({
              entries: entries.slice(0, 256).map(({ name, kind }) => ({ name, kind })),
              truncated: entries.length > 256,
            }),
          };
        },
        extraRoot === undefined ? [] : [extraRoot],
      );
    },
  } satisfies ToolDefinition);
  for (const name of [WORKSPACE_FIND, WORKSPACE_SEARCH] as const) {
    if (options.includeFileTool?.(name) === false) continue;
    const content = name === WORKSPACE_SEARCH;
    registry.register({
      ...common,
      name,
      executionTarget: "workspace",
      description:
        (content
          ? "Search literal text across UTF-8 files and return root-relative paths, line numbers and previews. Optional pattern filters filenames."
          : "Find files by a glob such as **/*.ts and return root-relative paths.") +
        " Searches one authorized folder. Pass rootId, grantId or use the selected working directory. Skips hidden files, node_modules and symlinks. No command permissions required.",
      inputSchema: {
        type: "object",
        properties: {
          path: {
            type: "string",
            minLength: 1,
            maxLength: 4096,
            description: "Relative subdirectory, default '.'",
          },
          rootId: { type: "string", minLength: 1, maxLength: 128 },
          grantId: { type: "string", minLength: 1, maxLength: 128 },
          pattern: { type: "string", minLength: 1, maxLength: 160 },
          limit: { type: "integer", minimum: 1, maximum: 60 },
          ...(content
            ? {
                query: { type: "string", minLength: 1, maxLength: 160 },
                caseSensitive: { type: "boolean" },
              }
            : {}),
        },
        required: [content ? "query" : "pattern"],
        additionalProperties: false,
      },
      runtimeBinding: createToolRuntimeBinding({
        implementationId: workspaceSearchImplementations[name],
        implementationRevision: "1",
        configuration: { generationKey },
      }),
      async invoke(invocation) {
        const input = workspaceInput(invocation.input);
        const grantId =
          input.grantId === undefined ? undefined : requiredWorkspaceString(input, "grantId");
        const grant =
          grantId === undefined
            ? undefined
            : await options.accessCoordinator.requireGrant(invocation, grantId, ["read"]);
        const result = await run(
          invocation,
          async (fs) => {
            const { canonical, entry } = await resolveTarget(
              { ...input, path: searchDirectory(input) },
              fs,
              grant,
            );
            const pathPrefix = relative(entry.path, canonical).split(sep).join("/");
            if (
              pathPrefix.split("/").some((part) => part.startsWith(".") || part === "node_modules")
            )
              throw new Error("Search target is outside visible project files");
            return await withFileSystem(environment, [entry], (scoped) =>
              searchWorkspace({
                fs: scoped,
                directory: canonical,
                rootId: entry.id,
                pathPrefix,
                name,
                input,
                signal: invocation.signal,
              }),
            );
          },
          grant === undefined ? [] : [grant],
        );
        return {
          outcome: "succeeded",
          toolCallId: invocation.toolCallId,
          content: jsonToolResultContent({
            ...result,
            ...(grantId === undefined ? {} : { grantId }),
          }),
        };
      },
    });
  }
  registry.register({
    ...common,
    name: "workspace_read_text",
    description:
      "Read a bounded UTF-8 snapshot (up to 4 MiB), with a full-file sha256 for edits. Optional startLine/lineCount select 1-based lines; copy nextCursor unchanged as cursor to continue a truncated read, including long lines; cursors are bound to the file version; output is capped at 64 KiB, so check truncated/partialLine before treating it as a full file. For an absolute path outside the listed roots, call workspace_request_access for its directory first. For relative paths supply rootId, a grantId from workspace_list_folders, or use the selected cwd. Results include applicable scoped project instructions and skills; apply them only within that root. Available root IDs: " +
      generation.roots.map(({ root }) => root.id).join(", "),
    inputSchema: {
      type: "object",
      properties: {
        cursor: {
          type: "string",
          minLength: 1,
          maxLength: 512,
          description:
            "Copy nextCursor unchanged from the previous read of this file. Cannot accompany startLine.",
        },
        startLine: { type: "integer", minimum: 1 },
        lineCount: { type: "integer", minimum: 1 },
        path: { type: "string", minLength: 1, maxLength: 4096 },
        rootId: { type: "string", minLength: 1, maxLength: 128 },
        grantId: { type: "string", minLength: 1, maxLength: 128 },
      },
      required: ["path"],
      additionalProperties: false,
    },
    runtimeBinding: createToolRuntimeBinding({
      implementationId: WORKSPACE_READ_IMPLEMENTATION,
      implementationRevision: "3",
      configuration: { generationKey },
    }),
    async invoke(invocation) {
      const rawInput = workspaceInput(invocation.input);
      const grantId =
        rawInput.grantId === undefined ? undefined : requiredWorkspaceString(rawInput, "grantId");
      const dynamicRoot =
        grantId === undefined
          ? undefined
          : await options.accessCoordinator.requireGrant(invocation, grantId, ["read"]);
      const inheritedRoot = await absoluteReadRoot(invocation, rawInput);
      const extraRoot = dynamicRoot ?? inheritedRoot;
      return await run(
        invocation,
        async (fs) => {
          const input = workspaceInput(invocation.input);
          const { canonical, selectedEntry, entry } = await resolveTarget(input, fs, extraRoot);
          const tool = new WorkspaceReadTextTool({
            scopeId: generationKey.replace(/[^A-Za-z0-9_.:-]/gu, "_"),
            rootDir: entry.path,
            fileSystem: fs,
            maxFileBytes: 4 * 1024 * 1024,
            maxOutputBytes: 65_536,
          });
          const result = await tool.invoke({
            ...invocation,
            input: {
              path: relative(entry.path, canonical),
              ...(input.cursor === undefined ? {} : { cursor: input.cursor }),
              ...(input.startLine === undefined ? {} : { startLine: input.startLine }),
              ...(input.lineCount === undefined ? {} : { lineCount: input.lineCount }),
            },
          });
          if (result.outcome !== "succeeded") return result;
          if (extraRoot !== undefined) return result;
          const context = await scopedWorkspaceReadContext(
            selectedEntry ?? {
              root: entry,
              instructions: generation.instructions,
              skills: generation.skills,
            },
            dirname(canonical),
            fs,
          );
          return {
            ...result,
            content: [...result.content, ...jsonToolResultContent(context)],
          };
        },
        extraRoot === undefined ? [] : [extraRoot],
      );
    },
  } satisfies ToolDefinition);
  registry.register({
    ...common,
    name: "workspace_read_image",
    description:
      "Read a PNG, JPEG, GIF or WebP image within existing Host authority and return its actual pixels to an image-capable model. Use this for local images instead of workspace_read_text or command-line metadata inspection. For an absolute path outside the listed roots, call workspace_request_access for its directory first. For relative paths supply rootId, a grantId from workspace_list_folders, or use the selected cwd. Available root IDs: " +
      generation.roots.map(({ root }) => root.id).join(", "),
    inputSchema: {
      type: "object",
      properties: {
        path: { type: "string", minLength: 1, maxLength: 4096 },
        rootId: { type: "string", minLength: 1, maxLength: 128 },
        grantId: { type: "string", minLength: 1, maxLength: 128 },
      },
      required: ["path"],
      additionalProperties: false,
    },
    runtimeBinding: createToolRuntimeBinding({
      implementationId: WORKSPACE_READ_IMAGE_IMPLEMENTATION,
      implementationRevision: "1",
      configuration: { generationKey },
    }),
    async invoke(invocation) {
      const rawInput = workspaceInput(invocation.input);
      const grantId =
        rawInput.grantId === undefined ? undefined : requiredWorkspaceString(rawInput, "grantId");
      const dynamicRoot =
        grantId === undefined
          ? undefined
          : await options.accessCoordinator.requireGrant(invocation, grantId, ["read"]);
      const inheritedRoot = await absoluteReadRoot(invocation, rawInput);
      const extraRoot = dynamicRoot ?? inheritedRoot;
      return await run(
        invocation,
        async (fs) => {
          const input = workspaceInput(invocation.input);
          const { canonical, entry } = await resolveTarget(input, fs, extraRoot);
          const tool = new WorkspaceReadImageTool({
            scopeId: generationKey.replace(/[^A-Za-z0-9_.:-]/gu, "_"),
            rootDir: entry.path,
            fileSystem: fs,
          });
          return await tool.invoke({
            ...invocation,
            input: { path: relative(entry.path, canonical) },
          });
        },
        extraRoot === undefined ? [] : [extraRoot],
      );
    },
  } satisfies ToolDefinition);
  if (options.includeFileTool?.(WORKSPACE_DOCUMENT) !== false)
    registry.register({
      ...common,
      name: WORKSPACE_DOCUMENT,
      executionTarget: "workspace",
      description:
        "Read text from a PDF, DOCX or XLSX in an authorized folder. Defaults to the first 12 pages, paragraphs or rows. For Excel optionally select a sheet. Returns locators and next position when more content is available. Use for Office and PDF files instead of the plain text reader.",
      inputSchema: {
        type: "object",
        required: ["path"],
        additionalProperties: false,
        properties: {
          path: { type: "string", minLength: 1, maxLength: 4096 },
          rootId: { type: "string", minLength: 1, maxLength: 128 },
          grantId: { type: "string", minLength: 1, maxLength: 128 },
          start: { type: "integer", minimum: 1, maximum: 1_048_576 },
          count: { type: "integer", minimum: 1, maximum: 30 },
          sheet: { type: "string", minLength: 1, maxLength: 100 },
        },
      },
      runtimeBinding: createToolRuntimeBinding({
        implementationId: WORKSPACE_DOCUMENT_IMPLEMENTATION,
        implementationRevision: "1",
        configuration: { generationKey },
      }),
      async invoke(invocation) {
        const input = workspaceInput(invocation.input);
        const grantId =
          input.grantId === undefined ? undefined : requiredWorkspaceString(input, "grantId");
        const dynamic =
          grantId === undefined
            ? undefined
            : await options.accessCoordinator.requireGrant(invocation, grantId, ["read"]);
        const extraRoot = dynamic ?? (await absoluteReadRoot(invocation, input));
        const result = await run(
          invocation,
          async (fs) => {
            const { canonical } = await resolveTarget(input, fs, extraRoot);
            return await readWorkspaceDocument(fs, canonical, input, invocation.signal);
          },
          extraRoot === undefined ? [] : [extraRoot],
        );
        return {
          outcome: "succeeded",
          toolCallId: invocation.toolCallId,
          content: jsonToolResultContent(result),
        };
      },
    });
  if (exactCommandPolicy !== undefined) registry.register(createCommandTool(exactCommandPolicy));
  for (const tool of options.mutationTools ?? []) registry.register(tool);
  registry.register(
    createReviewTool({ generation, generationKey, workspaceStore: options.workspaceStore }),
  );
  registry.register({
    ...common,
    name: "workspace_activate_skill",
    description:
      "Activate a frozen project skill. Pass its rootId and unqualified skill name from workspace_read_text or the scoped catalog.",
    inputSchema: {
      type: "object",
      properties: {
        rootId: { type: "string", minLength: 1 },
        name: { type: "string", minLength: 1 },
      },
      required: ["rootId", "name"],
      additionalProperties: false,
    },
    runtimeBinding: createToolRuntimeBinding({
      implementationId: "wanex.assistant.workspace.skill",
      implementationRevision: "1",
      configuration: { generationKey },
    }),
    async invoke(invocation) {
      return await run(invocation, async (fs) => {
        const input = workspaceInput(invocation.input);
        const root = generation.roots.find(
          (entry) => entry.root.id === requiredWorkspaceString(input, "rootId"),
        );
        if (root === undefined) throw new Error("workspace skill root is not authorized");
        const tool = new SkillActivationTool({
          snapshot: root.skills,
          fs: discoveryFileSystem(fs),
          maxIndexedFiles: 64,
        });
        return await tool.invoke({
          ...invocation,
          input: { name: requiredWorkspaceString(input, "name") },
        });
      });
    },
  } satisfies ToolDefinition);
  function createCommandTool(exactPolicy: WorkspaceProgramPolicy): ToolDefinition {
    return {
      name: "workspace_exec",
      description:
        "Run one approved executable with structured arguments inside an authorized workspace directory. Commands remain subject to the current access preset and an OS sandbox; shell strings are not accepted. Outside full access, available executable names: " +
        commandPrograms.join(", "),
      inputSchema: {
        type: "object",
        properties: {
          rootId: { type: "string", minLength: 1, maxLength: 128 },
          grantId: { type: "string", minLength: 1, maxLength: 128 },
          program: { type: "string", minLength: 1, maxLength: 64 },
          args: {
            type: "array",
            items: { type: "string", maxLength: 16_384 },
            maxItems: 256,
          },
          cwd: { type: "string", minLength: 1, maxLength: 4_096 },
          timeoutMs: { type: "integer", minimum: 1, maximum: 300_000 },
        },
        required: ["program", "args"],
        oneOf: [
          { type: "object", properties: { rootId: {} }, required: ["rootId"] },
          { type: "object", properties: { grantId: {} }, required: ["grantId"] },
        ],
        additionalProperties: false,
      },
      runtimeBinding: createToolRuntimeBinding({
        implementationId: "wanex.workspace.tool.exec",
        implementationRevision: "1",
        configuration: { generationKey, programs: commandPrograms },
      }),
      risk: "external",
      idempotent: false,
      concurrency: "exclusive",
      resultMode: "immediate",
      annotations: { destructiveHint: true, openWorldHint: true },
      async invoke(invocation) {
        await assertAuthority();
        if (invocation.signal?.aborted) throw new Error("workspace operation cancelled");
        const input = workspaceInput(invocation.input);
        const rootId =
          input.rootId === undefined ? undefined : requiredWorkspaceString(input, "rootId");
        const grantId =
          input.grantId === undefined ? undefined : requiredWorkspaceString(input, "grantId");
        if ((rootId === undefined) === (grantId === undefined))
          throw new Error("workspace command requires exactly one of rootId or grantId");
        const root =
          grantId === undefined
            ? generation.roots.find(({ root: candidate }) => candidate.id === rootId)?.root
            : await options.accessCoordinator.requireGrant(invocation, grantId, ["read"]);
        if (root === undefined) throw new Error("workspace command root is not authorized");
        await options.observeRoot?.(root, grantId);
        const preset = generation.permissions?.preset ?? "read_only";
        const effects = preset === "read_only" ? (["read"] as const) : root.effects;
        const scope = await environment.bind({
          scopeId: `${generationKey}:exec:${root.id}:${invocation.idempotencyKey}`.replace(
            /[^A-Za-z0-9_.:-]/gu,
            "_",
          ),
          policy: {
            revision: 1,
            filesystem: {
              roots: [{ id: root.id, effects }],
              maxReadBytes: 1_048_576,
              maxDirectoryEntries: 4_096,
            },
            process: {
              oneShot: true,
              managed: true,
              cleanup: environment.capabilities.process.cleanup,
              environmentVariables: [],
            },
            network:
              preset === "read_only" && environment.capabilities.network.enforcement === "os"
                ? "denied"
                : "unrestricted",
            isolation: "os",
            pty: false,
          },
          fileSystemRoots: [{ id: root.id, path: root.path }],
        });
        try {
          await assertAuthority();
          if (invocation.signal?.aborted) throw new Error("workspace operation cancelled");
          const command = new WorkspaceExecTool({
            scopeId: `${generationKey}:exec`,
            rootDir: root.path,
            fileSystem: scope.fileSystem,
            executionProcess: scope.process,
            programPolicy: preset === "full_access" ? unrestrictedCommandPolicy : exactPolicy,
          });
          const result = await command.invoke(invocation);
          await assertAuthority();
          return result;
        } finally {
          await scope.close();
        }
      },
    };
  }
  const guarded = new ToolRegistry();
  for (const descriptor of registry.list()) {
    const tool = registry.get(descriptor.name)!;
    guarded.register({
      ...tool,
      ...([
        "workspace_read_text",
        "workspace_read_image",
        "workspace_list_directory",
        "workspace_present_files",
        "workspace_exec",
      ].includes(tool.name)
        ? { executionTarget: "workspace" as const }
        : {}),
      ...workspaceActivity(tool.name, generation),
      invoke: (invocation) =>
        options.accessCoordinator.runTool(generation, tool, invocation, async () => {
          if (
            options.observeRoot &&
            tool.risk === "mutating" &&
            tool.name !== WORKSPACE_ACCESS_TOOL
          ) {
            const input = workspaceInput(invocation.input);
            for (const value of Array.isArray(input.changes) ? input.changes : [input]) {
              const target = workspaceInput(value);
              if (typeof target.grantId === "string")
                await options.observeRoot(
                  await options.accessCoordinator.requireGrant(invocation, target.grantId, [
                    "read",
                  ]),
                  target.grantId,
                );
            }
          }
          return tool.invoke(invocation);
        }),
    });
  }
  return guarded;
}

export const unrestrictedCommandPolicy: WorkspaceProgramPolicy = {
  snapshot: () => ({ kind: "unrestricted" }),
  authorize: ({ program }) =>
    /^[^\u0000-\u001f\u007f]{1,64}$/u.test(program)
      ? {
          status: "allow",
          executable: program,
          reason: "full access allows the selected executable",
        }
      : { status: "deny", reason: "workspace program is invalid" },
};

function createReviewTool(options: {
  readonly generation: WorkspaceGeneration;
  readonly generationKey: string;
  readonly workspaceStore: WorkspaceStore;
}): ToolDefinition {
  return {
    name: "workspace_review_changeset",
    description:
      "Review the durable text changeset and its apply/undo history without changing files.",
    inputSchema: {
      type: "object",
      properties: {
        rootId: { type: "string", minLength: 1, maxLength: 128 },
        changeSetId: { type: "string", minLength: 1, maxLength: 256 },
      },
      required: ["rootId", "changeSetId"],
      additionalProperties: false,
    },
    runtimeBinding: createToolRuntimeBinding({
      implementationId: "wanex.assistant.workspace.review-changeset",
      implementationRevision: "1",
      configuration: { generationKey: options.generationKey },
    }),
    risk: "read_only",
    idempotent: true,
    concurrency: "parallel_safe",
    resultMode: "immediate",
    async invoke(invocation) {
      const input = workspaceInput(invocation.input);
      const rootId = requiredWorkspaceString(input, "rootId");
      if (!options.generation.roots.some(({ root }) => root.id === rootId))
        throw new Error("workspace root is not authorized");
      const changeSetId = requiredWorkspaceString(input, "changeSetId");
      const changeSet = await options.workspaceStore.getWorkspaceChangeSet({ changeSetId });
      if (changeSet === null || changeSet.workspaceId !== `${options.generationKey}:${rootId}`)
        throw new Error("workspace changeset does not exist for this root");
      const operations = await options.workspaceStore.listWorkspaceChangeOperations({
        changeSetId,
      });
      // Preservation metadata belongs to execution/recovery, not model review.
      const publicChangeSet = modelChangeSet(changeSet);
      const publicOperations = operations.map(modelChangeOperation);
      return {
        outcome: "succeeded",
        toolCallId: invocation.toolCallId,
        content: jsonToolResultContent(
          JSON.parse(
            JSON.stringify({ changeSet: publicChangeSet, operations: publicOperations }),
          ) as JsonValue,
        ),
      };
    },
  };
}
