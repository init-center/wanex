import type { CoreStore } from "@wanex/storage";
import type { DelegationStore } from "@wanex/storage/delegation";
import type { ResolveSessionTurnAgentContextRequest } from "@wanex/runtime/execution";
import {
  ToolRegistry,
  createToolRuntimeBinding,
  type ToolPermissionPolicy,
} from "@wanex/runtime/tools";
import type { SessionTurnExecutionBinding } from "@wanex/protocol";
import { isPublicQuery } from "../public-query/tools.js";

function record(value: unknown): value is Record<string, import("@wanex/protocol").JsonValue> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

export async function childTaskContext(
  storage: CoreStore,
  graphs: DelegationStore,
  request: ResolveSessionTurnAgentContextRequest,
) {
  const metadata = request.origin?.metadata;
  const graphId = metadata?.agentTaskGraphId;
  if (graphId === undefined) return undefined;
  const parentSessionId = metadata?.parentSessionId,
    parentTurnId = metadata?.parentTurnId,
    taskId = metadata?.agentTaskId;
  const access = metadata?.agentTaskAccess;
  if (
    request.origin?.kind !== "agent" ||
    typeof graphId !== "string" ||
    typeof parentSessionId !== "string" ||
    typeof parentTurnId !== "string" ||
    typeof taskId !== "string" ||
    (access !== "read_only" && access !== "isolated" && access !== "isolated_workspace") ||
    request.origin.parentRef !== graphId ||
    request.origin.sourceRef !== parentTurnId
  )
    throw new Error("Invalid child task origin");
  const rawWorkspace = metadata?.agentTaskWorkspace;
  let workspace: import("@wanex/protocol").AgentTaskWorkspaceBinding | undefined;
  if (access === "isolated_workspace") {
    if (!record(rawWorkspace) || typeof rawWorkspace.task_id !== "string" || typeof rawWorkspace.workspace_id !== "string" || !record(rawWorkspace.root_identity)) throw new Error("Missing child workspace binding");
    const root = rawWorkspace.root_identity;
    for (const key of ["host_id", "generation_key", "root_id", "device", "inode"]) if (typeof root[key] !== "string" || !root[key]) throw new Error("Invalid child workspace root");
    workspace = { taskId: rawWorkspace.task_id, workspaceId: rawWorkspace.workspace_id,
      rootIdentity: { hostId: root.host_id as string, generationKey: root.generation_key as string, rootId: root.root_id as string, device: root.device as string, inode: root.inode as string } };
  } else if (rawWorkspace !== undefined && rawWorkspace !== null) throw new Error("Unexpected child workspace binding");
  const [parent, parentSession] = await Promise.all([
    storage.getSessionTurn(parentTurnId),
    storage.getSession(parentSessionId),
  ]);
  if (!parent || parent.sessionId !== parentSessionId || !parentSession || (parentSession.scope !== undefined && parentSession.scope.kind !== "team"))
    throw new Error("Child task parent is unavailable");
  if (request.phase === "inheritance") {
    if (
      request.executionBinding.digest !== parent.executionBinding.digest ||
      parent.state !== "running"
    )
      throw new Error("Child task lost its active parent");
  } else {
    if (request.phase !== "execution")
      throw new Error("Child tasks require an inherited execution");
    const [session, graph, nodes, turn] = await Promise.all([
      storage.getSession(request.sessionId),
      graphs.getDelegationGraph({ graphId }),
      graphs.listDelegationGraphNodes({ graphId }),
      storage.getSessionTurn(request.turnId),
    ]);
    const node = nodes.find((node) => node.id === taskId);
    const payload = node?.payload as
      | { session_id?: string; input_id?: string; turn_id?: string; access?: string; workspace?: unknown }
      | undefined;
    if (
      !turn ||
      turn.sessionId !== request.sessionId ||
      turn.primaryInputId !== request.inputId ||
      turn.executionBinding.digest !== request.executionBinding.digest ||
      !session ||
      session.scope?.kind !== "agent_task" ||
      session.scope.id !== graphId ||
      !record(graph?.metadata) ||
      graph.metadata.kind !== "agent_tasks" ||
      graph.metadata.parentTurnId !== parentTurnId ||
      graph.metadata.parentSessionId !== parentSessionId ||
      payload?.session_id !== request.sessionId ||
      payload.input_id !== request.inputId ||
      payload.access !== access ||
      (access === "isolated_workspace" && canonical(payload.workspace) !== canonical(rawWorkspace)) ||
      payload.turn_id !== request.turnId
    )
      throw new Error("Child task does not match its durable plan");
  }
  const input = (
    await storage.readSessionTurnQueue({ sessionId: parentSessionId, lookupTurnId: parentTurnId })
  ).lookup?.input;
  if (!input) throw new Error("Child task source is missing");
  const sourceRequest: ResolveSessionTurnAgentContextRequest = {
    phase: "execution",
    sessionId: parentSessionId,
    turnId: parentTurnId,
    inputId: parent.primaryInputId,
    executionBinding: parent.executionBinding,
    ...(input.origin === undefined ? {} : { origin: input.origin }),
    signal: request.signal,
  };
  return { binding: parent.executionBinding, sourceRequest, access, workspace } as const;
}
function declaredTools(binding: SessionTurnExecutionBinding | undefined) {
  const snapshot = binding?.toolSnapshot;
  return record(snapshot) && Array.isArray(snapshot.tools) ? snapshot.tools : [];
}
export function hasDelegate(binding: SessionTurnExecutionBinding | undefined): boolean {
  return declaredTools(binding).some(
    (item) => record(item) && record(item.descriptor) && item.descriptor.name === "agent_delegate",
  );
}
function canonical(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(canonical).join(",")}]`;
  if (value !== null && typeof value === "object")
    return `{${Object.keys(value)
      .sort()
      .map((key) => `${JSON.stringify(key)}:${canonical((value as Record<string, unknown>)[key])}`)
      .join(",")}}`;
  return JSON.stringify(value);
}
export function childTaskTools(
  tools: ToolRegistry | undefined,
  binding: SessionTurnExecutionBinding,
  access: "read_only" | "isolated" | "isolated_workspace",
  includeQuery: (name: string) => boolean,
) {
  const result = new ToolRegistry();
  const admitted = new Set(declaredTools(binding).map(canonical));
  for (const descriptor of tools?.list() ?? []) {
    const tool = tools!.get(descriptor.name)!;
    const publicRead = isPublicQuery(tool) && includeQuery(descriptor.name);
    if (
      !(publicRead || (access === "isolated_workspace" && descriptor.executionTarget === "workspace") || (access !== "isolated_workspace" && descriptor.risk === "read_only" && descriptor.effectScope === undefined) ||
        (access === "isolated" && descriptor.risk === "mutating" && descriptor.effectScope === "isolated" && descriptor.concurrency === "exclusive")) ||
      descriptor.resultMode !== "immediate" ||
      ["agent_delegate", "team_delegate", "workspace_request_access"].includes(descriptor.name)
    )
      continue;
    const candidate = new ToolRegistry();
    candidate.register(tool);
    if (admitted.has(canonical(candidate.snapshot().tools[0]))) result.register(tool);
  }
  if (access === "isolated" && !result.list().some((d) => d.effectScope === "isolated"))
    throw new Error("Isolated child capability is unavailable in the admitted parent");
  return result;
}
export function agentTaskPolicy(base: ToolPermissionPolicy): ToolPermissionPolicy {
  return {
    snapshot: () =>
      createToolRuntimeBinding({
        implementationId: "wanex.assistant-host.agent-task-policy",
        implementationRevision: "1",
        configuration: {
          base: base.snapshot() as unknown as import("@wanex/protocol").JsonValue,
          delegation: "bounded_explicit_access_children",
        },
      }),
    async authorize(request) {
      const d = request.descriptor;
      if (
        d.name === "agent_delegate" &&
        d.risk === "external" &&
        d.idempotent &&
        d.concurrency === "exclusive" &&
        d.resultMode === "deferred"
      )
        return { status: "allow", reason: "assistant_read_only_child_tasks" };
      return base.authorize(request);
    },
  };
}
