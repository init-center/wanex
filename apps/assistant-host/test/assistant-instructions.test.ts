import { describe, expect, it } from "vite-plus/test"
import { assistantInstructions } from "../src/context/instructions.js"

describe("Assistant product instructions", () => {
  it("keeps ordinary chat independent of file tools and project setup", () => {
    const text = assistantInstructions()
    expect(text).toContain("Greetings and ordinary questions need a direct, natural answer")
    expect(text).toContain("The presence of a tool is not a reason to call it")
    expect(text).toContain("do not routinely tell them to add a folder first")
    expect(text).toContain("Built-in workspace file tools are not composed")
    expect(text).toContain(`"platform":"${process.platform}"`)
    expect(text).toContain('"workspace":null')
    expect(text).not.toContain(process.cwd())
    expect(text).toContain("do not grant permissions")
    expect(text).toContain("do not repeat a possibly completed side-effecting action")
  })

  it("separates frozen Host roots, cwd and dynamic grants without claiming a shell", () => {
    const text = assistantInstructions({ hostId: "server-1", cwd: { rootId: "root-1", relativePath: "src" },
      roots: [{ rootId: "root-1", effects: ["read"] }, { rootId: "root-2", effects: ["read", "write"] }] })
    expect(text).toContain('"hostId":"server-1"')
    expect(text).toContain('"cwd":{"rootId":"root-1","relativePath":"src"}')
    expect(text).toContain('"effects":["read","write"]')
    expect(text).toContain("not the client")
    expect(text).toContain("not a live or exhaustive list")
    expect(text).toContain("Do not claim a shell")
    expect(text).toContain("empty list alone does not mean no files are readable")
    expect(text).toContain("does not authorize uploading files")
  })
  it("describes an already prepared default workspace without requiring another setup confirmation", () => {
    const text = assistantInstructions({ hostId: "owned", defaultWorkspace: { rootId: "task-root", kind: "session_owned" }, cwd: { rootId: "task-root", relativePath: "." }, roots: [{ rootId: "task-root", effects: ["read", "write", "create", "remove"] }] })
    expect(text).toContain('"defaultWorkspace":{"rootId":"task-root","kind":"session_owned"}')
    expect(text).toContain("Host has already prepared")
    expect(text).toContain("confirm empty-directory setup")
    expect(text).toContain("does not require creating sample files")
    expect(text).not.toContain("workspace_prepare_task_directory")
  })
})
