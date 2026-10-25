import { describe, expect, it } from "vite-plus/test"
import { isSurfaceCommandValue } from "../src/surface/validation/results.js"

describe("workspace folder Surface display metadata", () => {
  const folder = { grantId: "grant_project", name: "project", displayPath: "/Users/person/work/project", access: "read" }
  const listing = (row: unknown) => ({ kind: "assistant.workspace-folders", available: true, canPick: true, folders: [row], recent: [] })

  it("admits a display path while rejecting missing, malformed and authority-bearing metadata", () => {
    expect(isSurfaceCommandValue(listing(folder), "listWorkspaceFolders")).toBe(true)
    const { displayPath: _, ...missing } = folder
    for (const row of [missing, { ...folder, displayPath: null }, { ...folder, displayPath: 42 }, { ...folder, displayPath: "" }, { ...folder, root: { path: folder.displayPath, effects: ["write"] } }]) {
      expect(isSurfaceCommandValue(listing(row), "listWorkspaceFolders")).toBe(false)
    }
  })
})
