import { isPublicQuery } from "../public-query/tools.js";
import { ToolRegistry, createToolRuntimeBinding, type ToolPermissionPolicy } from "@wanex/runtime/tools";

export const planningInstructions = [
  "This turn is in conversational Plan mode. Investigate, read and search within existing authority, discuss requirements and refine a plan with the user.",
  "Do not execute commands, edit files, change external systems, delegate work or request additional permissions. The mode never grants access.",
  "Use request_user_input for necessary decisions that available context cannot resolve. If that tool is unavailable, ask in ordinary prose. When a concrete plan is ready for explicit user approval, put the complete human-readable Markdown plan in one <proposed_plan>...</proposed_plan> block with each tag on its own line. Do not use that block for questions, progress, alternatives or an incomplete plan.",
  "Write executable steps as one top-level numbered list starting at 1; use each item’s first line as its concise title and indent its details, code and sublists beneath it. Put background before the list. Do not number examples as top-level steps.",
  "A request to implement while this mode is active still requires the user to leave Plan mode or explicitly use the application's plan execution action. Do not claim execution has happened.",
].join("\n");

export function planningTools(source: ToolRegistry | undefined): ToolRegistry {
  const tools = new ToolRegistry();
  for (const descriptor of source?.list() ?? []) {
    const tool = source!.get(descriptor.name)!;
    if (allowed(descriptor.name, descriptor.risk) || isPublicQuery(tool)) tools.register(tool);
  }
  return tools;
}

export function planningPolicy(base: ToolPermissionPolicy | undefined, tools?: ToolRegistry): ToolPermissionPolicy {
  return {
    snapshot: () => createToolRuntimeBinding({
      implementationId: "wanex.assistant.plan-policy", implementationRevision: "1",
      configuration: { base: base === undefined ? null : JSON.parse(JSON.stringify(base.snapshot())) },
    }),
    authorize: async request => {
      if (!allowed(request.descriptor.name, request.descriptor.risk) && !isPublicQuery(tools?.get(request.descriptor.name))) return { status: "deny", reason: "plan_mode_read_only" };
      if (!base) return { status: "deny", reason: "plan_mode_requires_host_authority" };
      const decision = await base.authorize(request);
      return decision.status === "approval_required" ? { status: "deny", reason: "plan_mode_existing_authority_only" } : decision;
    },
  };
}

function allowed(name: string, risk: string): boolean {
  return risk === "read_only" && !["workspace_request_access", "agent_delegate", "workspace_run_command", "workspace_exec"].includes(name);
}
