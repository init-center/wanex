import { expect, it } from "vite-plus/test"
import { parseConfigureWorkspacePermissions } from "../src/surface/input/workspace-folders.js"
import { parseSurfaceConversationApprovalRequest } from "../src/surface/input/conversation.js"

it("accepts only the preset contract, never client filesystem or reviewer claims", () => {
  const request = { hostId: "host", expectedRevision: null, preset: "workspace_edit" }
  expect(parseConfigureWorkspacePermissions(request)).toEqual(request)
  for (const fields of [{ roots: ["/"] }, { network: "unrestricted" }, { reviewer: "automatic" }, { expectedRevision: undefined }, { expectedRevision: -1 }, { confirmFullAccess: "true" }]) expect(() => parseConfigureWorkspacePermissions({ ...request, ...fields })).toThrow()
})
it("keeps directory scope separate from the native once/deny decision", () => {
  const request = { approvalId: "approval", expectedApprovalRevision: 1, decision: "approve_once", reason: "Allow this conversation", workspaceScope: "session" }
  expect(parseSurfaceConversationApprovalRequest(request)).toEqual(request)
  expect(() => parseSurfaceConversationApprovalRequest({ ...request, workspaceScope: "forever" })).toThrow()
})
