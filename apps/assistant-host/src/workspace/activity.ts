import { basename, isAbsolute } from "node:path"
import type { JsonValue, ToolActivityAction, ToolActivityPresentation } from "@wanex/protocol"
import type { ToolDefinition, ToolExecutionResult } from "@wanex/runtime/tools"
import { bounded, commandPreview } from "../operation-detail-projection.js"

const operations: Readonly<Record<string, { readonly action: ToolActivityAction; readonly summary: string }>> = {
  workspace_present_files: { action: "read", summary: "Deliver files" },
  workspace_read_text: { action: "read", summary: "Read file" },
  workspace_read_image: { action: "read", summary: "Read image" },
  workspace_find_files: { action: "list", summary: "Find files" },
  workspace_search_text: { action: "read", summary: "Search file contents" },
  workspace_read_document: { action: "read", summary: "Read document" },
  workspace_list_directory: { action: "list", summary: "List directory" },
  workspace_list_folders: { action: "list", summary: "List conversation folders" },
  workspace_propose_changes: { action: "review", summary: "Propose changes" },
  workspace_apply_changeset: { action: "edit", summary: "Apply text changes" },
  workspace_prepare_isolated_changes: { action: "edit", summary: "Prepare isolated changes" },
  workspace_stop_preview: { action: "edit", summary: "Stop isolated preview" },
  workspace_undo_changeset: { action: "undo", summary: "Undo changes" },
  workspace_reapply_changeset: { action: "edit", summary: "Reapply changes" },
  workspace_review_changeset: { action: "review", summary: "Review changes" },
  workspace_activate_skill: { action: "activate", summary: "Activate skill" },
  workspace_request_access: { action: "access", summary: "Request folder access" },
  workspace_exec: { action: "execute", summary: "Run command" },
}

// These hooks own display evidence only. They never perform I/O or expose the
// delegated read's instruction payload, file body, grant IDs or native errors.
export function workspaceActivity(name: string, generation: {
  readonly roots: readonly { readonly root: { readonly id: string; readonly path: string } }[]
}): Pick<ToolDefinition, "presentCall" | "presentResult" | "presentFailure"> {
  const operation = operations[name]
  if (operation === undefined) return {}
  const { action, summary: defaultSummary } = operation
  function present(input: JsonValue, summary = defaultSummary): ToolActivityPresentation {
    const record = object(input)
    const changes = Array.isArray(record.files) ? record.files : Array.isArray(record.changes) ? record.changes : []
    const root = generation.roots.find(({ root }) => root.id === record.rootId)?.root
    const targets = name === "workspace_exec" && typeof record.program === "string"
      ? [bounded(commandPreview(record.program, Array.isArray(record.args) ? record.args.filter((arg): arg is string => typeof arg === "string") : []), 1000)]
      : changes.length > 0
      ? changes.slice(0, 32).map(change => safeTarget(object(change).path))
      : typeof record.path === "string" ? [safeTarget(record.path)]
      : typeof record.name === "string" ? [safeText(record.name)]
      : root === undefined ? [] : [safeText(basename(root.path))]
    return { action, summary, ...(targets.length === 0 ? {} : { targets }) }
  }
  return {
    presentCall: input => present(input),
    presentResult({ input, result }) {
      const data = resultObject(result)
      const details: { label: string; value: string }[] = [{ label: "Outcome", value: result.outcome === "succeeded" ? "Completed" : result.outcome === "ambiguous" ? "Needs recovery review" : "Not completed" }]
      let summary = operation.summary
      if (name === "workspace_request_access") {
        summary = data.authorization === "automatic_full_access"
          ? "Access granted automatically"
          : "Folder access granted"
      } else if (name === "workspace_read_text") {
        for (const [field, label] of [["totalBytes", "File bytes"], ["retainedBytes", "Returned bytes"]] as const) {
          if (typeof data[field] === "number") details.push({ label, value: String(data[field]) })
        }
        if (data.truncated === true) details.push({ label: "Output", value: "Truncated" })
      } else if (name === "workspace_read_image") {
        if (typeof data.mediaType === "string") details.push({ label: "Format", value: safeText(data.mediaType) })
        if (typeof data.sizeBytes === "number") details.push({ label: "Image bytes", value: String(data.sizeBytes) })
      } else if (name === "workspace_list_directory" || name === "workspace_list_folders") {
        const entries = Array.isArray(data.entries) ? data.entries : Array.isArray(data.folders) ? data.folders : []
        details.push({ label: "Entries", value: `${entries.length}${data.truncated === true ? "+ (truncated)" : ""}` })
        for (const [index, entry] of entries.slice(0, 12).entries()) {
          const item = object(entry)
          if (typeof item.name === "string") details.push({ label: `${index + 1}. ${item.kind === "directory" ? "Directory" : "Entry"}`, value: safeText(item.name) })
        }
        if (entries.length > 12) details.push({ label: "Preview", value: `${entries.length - 12} more entries not shown` })
      } else if (name === "workspace_apply_changeset") {
        const roots = Array.isArray(data.roots) ? data.roots : []
        let completed = 0
        let unchanged = 0
        let total = 0
        let omitted = 0
        for (const value of roots) {
          const root = object(value)
          const contents = Array.isArray(root.content) ? root.content : []
          const report = object(contents.find(part => object(part).type === "json"))
          const receipt = object(report.value)
          const matches = root.outcome === "succeeded" && receipt.status === "already_applied"
          const applied = root.outcome === "succeeded" && (receipt.status === "applied" || matches)
          if (matches) unchanged++
          total++
          if (applied) completed++
          const files = Array.isArray(receipt.files) ? receipt.files : []
          for (const file of files) {
            if (details.length >= 15) { omitted++; continue }
            const entry = object(file)
            details.push({ label: safeTarget(entry.path), value: matches ? "Already matches; no file write needed" : applied ? safeText(entry.kind) : "Not applied" })
          }
          if (!applied) {
            if (details.length < 15) details.push({ label: `Root ${total}`, value: root.outcome === "ambiguous" ? "Needs recovery review" : receipt.status === "conflicted" ? "Baseline conflict; not applied" : "Not applied" })
            else omitted++
          }
        }
        if (omitted > 0) details.push({label:"Preview",value:`${omitted} additional result rows not shown; review changes for full details`})
        details[0] = { label: "Outcome", value: unchanged > 0 ? completed === total ? "Completed" : "Not completed" : `${completed}/${total} roots applied` }
        summary = total > 0 && total === unchanged ? "Already matches; no file write needed" : total > 0 && total === completed ? "Applied text changes" : "Changes need review"
      } else if (name === "workspace_undo_changeset" || name === "workspace_reapply_changeset") {
        const receipt = object(data.receipt)
        if (receipt.status === "conflicted") {
          summary = "Changes need review"
          details[0] = {label:"Outcome",value:"Baseline conflict; not applied"}
        } else if (receipt.status === "applied") details[0] = {label:"Outcome",value:name === "workspace_undo_changeset" ? "Undone" : "Reapplied"}
      } else if (name === "workspace_stop_preview") {
        summary = data.stopped === true ? "Stopped isolated preview" : "Preview already stopped"
        details[0] = { label: "Outcome", value: data.stopped === true ? "Stopped" : "Already stopped" }
      }
      const preview = object(data.preview)
      if (preview.status === "ready" && typeof preview.url === "string") {
        summary = "Preview ready"
        details.push({ label: "Preview URL", value: safeText(preview.url) })
        if (typeof preview.expiresAt === "number") {
          details.push({ label: "Expires", value: new Date(preview.expiresAt).toISOString() })
        }
      }
      return { ...present(input, summary), details }
    },
    presentFailure({ input, reason }) {
      return { ...present(input), details: [{ label: "Outcome", value: reason === "timed_out" ? "Timed out" : reason === "cancelled" ? "Stopped" : "Failed" }] }
    },
  }
}

function resultObject(result: ToolExecutionResult): Record<string, JsonValue> {
  if (!("content" in result)) return {}
  const part = result.content.find(part => part.type === "json")
  return part?.type === "json" ? object(part.value) : {}
}
function object(value: unknown): Record<string, JsonValue> {
  return value !== null && typeof value === "object" && !Array.isArray(value) ? value as Record<string, JsonValue> : {}
}
function safeText(value: unknown): string {
  if (typeof value !== "string") return "Unnamed"
  const characters = Array.from(value.replace(/\p{Cc}/gu, " ").trim())
  return characters.length > 200 ? `${characters.slice(0, 197).join("")}...` : characters.join("") || "Unnamed"
}
function safeTarget(value: unknown): string {
  if (typeof value !== "string") return "Unnamed"
  const path = value.replaceAll("\\", "/")
  return safeText(isAbsolute(path) || /^[a-z]:\//iu.test(path) ? path.split("/").filter(Boolean).at(-1) : path)
}
