import { describe, expect, it } from "vite-plus/test"
import { normalizeToolActivityPresentation, type JsonValue } from "@wanex/protocol"
import { workspaceActivity } from "../src/workspace/activity.js"

const generation = { roots: [{ root: { id: "root-private", path: "/private/project" } }] }
const result = (value: JsonValue) => ({ outcome: "succeeded" as const, toolCallId: "call-private", content: [{ type: "json" as const, value }] })

describe("trusted Workspace activity presentation", () => {
  it("preserves semantic target and bounded read facts without leaking body, authority or instructions", () => {
    const hooks = workspaceActivity("workspace_read_text", generation)
    expect(hooks.presentCall!({path:"/private/project/README.md",rootId:"root-private"})).toEqual({action:"read",summary:"Read file",targets:["README.md"]})
    const view = hooks.presentResult!({input:{path:"docs/README.md"},result:result({text:"SECRET BODY",instructions:"INTERNAL",totalBytes:90,retainedBytes:20,truncated:true})})
    expect(view).toMatchObject({action:"read",targets:["docs/README.md"],details:[{label:"Outcome",value:"Completed"},{label:"File bytes",value:"90"},{label:"Returned bytes",value:"20"},{label:"Output",value:"Truncated"}]})
    expect(JSON.stringify(view)).not.toMatch(/SECRET|INTERNAL|root-private|private\/project/)
    expect(normalizeToolActivityPresentation(view)).toEqual(view)
  })
  it("bounds unicode, control characters, directory names and previews explicitly", () => {
    const hooks = workspaceActivity("workspace_list_directory", generation)
    const view = hooks.presentResult!({input:{path:"C:\\private\\folder"}, result:result({entries:Array.from({length:256},(_,index)=>({name:`file-${index}\n${"\u754c".repeat(400)}`,kind:"file"})),truncated:true})})
    expect(view.targets).toEqual(["folder"])
    expect(view.details).toHaveLength(15)
    expect(view.details?.[1]?.value).toBe("256+ (truncated)")
    expect(view.details?.at(-1)?.value).toBe("244 more entries not shown")
    expect(view.details?.[2]?.value.endsWith("...")).toBe(true)
    expect(() => normalizeToolActivityPresentation(view)).not.toThrow()
  })
  it("reports actual partial root outcomes, not outer transport success or invented diff stats", () => {
    const hooks = workspaceActivity("workspace_apply_changeset", generation)
    const view = hooks.presentResult!({input:{changes:[{path:"a.ts"},{path:"b.ts"}]},result:result({roots:[
      {outcome:"succeeded",content:[{type:"json",value:{status:"applied",files:[{path:"a.ts",kind:"update"}]}}]},
      {outcome:"succeeded",content:[{type:"json",value:{status:"conflicted",files:[]}}]},
    ]})})
    expect(view).toMatchObject({action:"edit",targets:["a.ts","b.ts"],summary:"Changes need review",details:[{label:"Outcome",value:"1/2 roots applied"},{label:"a.ts",value:"update"},{label:"Root 2",value:"Baseline conflict; not applied"}]})
    expect(JSON.stringify(view)).not.toMatch(/added|removed|baseText|targetText/)
  })
  it("makes large change-result preview truncation explicit within the presentation bound", () => {
    const files = Array.from({length:32},(_,index)=>({path:`file-${index}.txt`,kind:"update"}))
    const view = workspaceActivity("workspace_apply_changeset",generation).presentResult!({input:{changes:files},result:result({roots:[{outcome:"succeeded",content:[{type:"json",value:{status:"applied",files}}]}]})})
    expect(view.targets).toHaveLength(32)
    expect(view.details).toHaveLength(16)
    expect(view.details?.at(-1)).toEqual({label:"Preview",value:"18 additional result rows not shown; review changes for full details"})
    expect(() => normalizeToolActivityPresentation(view)).not.toThrow()
  })
  it("keeps failures safe and does not fabricate semantics for custom tools", () => {
    expect(workspaceActivity("custom_tool", generation)).toEqual({})
    expect(workspaceActivity("workspace_read_text",generation).presentFailure!({input:{path:"a.txt"},error:new Error("SECRET /private/path"),reason:"exception"})).toEqual({action:"read",summary:"Read file",targets:["a.txt"],details:[{label:"Outcome",value:"Failed"}]})
  })
  it("reports undo conflicts without native diagnostics", () => {
    const undo = workspaceActivity("workspace_undo_changeset",generation).presentResult!({input:{rootId:"root-private",changeSetId:"private-change"},result:result({receipt:{status:"conflicted",conflicts:[{path:"secret"}]}})})
    expect(undo).toMatchObject({summary:"Changes need review",details:[{label:"Outcome",value:"Baseline conflict; not applied"}]})
    expect(JSON.stringify(undo)).not.toMatch(/private-change|secret/)
  })
  it("shows a bounded preview URL and stop outcome without exposing worktree identity", () => {
    const started = workspaceActivity("workspace_prepare_isolated_changes", generation).presentResult!({
      input: { changes: [{ path: "app.ts" }] },
      result: result({
        preview: {
          status: "ready",
          id: "wprev_public",
          url: "http://127.0.0.1:4321/",
          expiresAt: 1_800_000_000_000
        }
      })
    })
    expect(started).toMatchObject({
      summary: "Preview ready",
      details: [
        { label: "Outcome", value: "Completed" },
        { label: "Preview URL", value: "http://127.0.0.1:4321/" },
        { label: "Expires", value: new Date(1_800_000_000_000).toISOString() }
      ]
    })
    expect(JSON.stringify(started)).not.toContain("worktree")
    const stopped = workspaceActivity("workspace_stop_preview", generation).presentResult!({
      input: { previewId: "wprev_public" },
      result: result({ previewId: "wprev_public", stopped: true })
    })
    expect(stopped).toMatchObject({
      summary: "Stopped isolated preview",
      details: [{ label: "Outcome", value: "Stopped" }]
    })
  })
})
