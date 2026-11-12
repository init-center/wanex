import { describe, expect, it } from "vite-plus/test"
import { materializeChangeSet, planChangeSetApply, planChangeSetUndo, sha256Text } from "../../src/changesets/index.js"
import { MAX_EDIT_FILE_BYTES } from "../../src/changesets/materialize.js"

const reader = (text: string | null) => ({ readText: async () => text })
const edit = (base: string, oldText = "world", newText = "世界") => ({
  id: "cs_local", changes: [{ path: "file.md", kind: "update" as const, baseSha256: sha256Text(base), edits: [{ oldText, newText }] }]
})

describe("materialized text editing", () => {
  it("does not invent permission evidence for historical deletions", async () => {
    await expect(planChangeSetUndo({ ...reader(null), defaultFileMode: async () => 0o600 }, {
      changeSetId: "legacy", status: "applied", conflicts: [], files: [{ path: "f", kind: "delete", beforeText: "old", beforeSha256: sha256Text("old") }]
    })).rejects.toMatchObject({ code: "unsupported_attributes" })
  })

  it("accepts hash-only full replacement and freezes complete before/after evidence", async () => {
    const plan = await materializeChangeSet(reader("before"), { id: "hash", changes: [{ path: "f", kind: "update", baseSha256: sha256Text("before"), targetText: "after" }] })
    expect(plan.changes[0]).toMatchObject({ baseText: "before", targetText: "after" })
    expect(plan.intentSha256).toHaveLength(64)
    await expect(planChangeSetApply(reader("before"), plan)).resolves.toMatchObject({ status: "applied" })
  })

  it("preserves BOM, CRLF, Chinese and lack of EOF newline outside exact snippets", async () => {
    const base = "\ufeff你好\r\nhello world\r\nlast"
    const plan = await materializeChangeSet(reader(base), edit(base))
    expect(plan.changes[0]?.targetText).toBe("\ufeff你好\r\nhello 世界\r\nlast")
    expect(plan.changes[0]).not.toHaveProperty("edits")
  })

  it("locates every edit on the original baseline", async () => {
    const plan = await materializeChangeSet(reader("one two"), { id: "batch", changes: [{ path: "f", kind: "update", baseSha256: sha256Text("one two"), edits: [{ oldText: "one", newText: "two" }, { oldText: "two", newText: "three" }] }] })
    expect(plan.changes[0]?.targetText).toBe("two three")
  })

  it.each([
    ["world world", "world", "ambiguous_match"],
    ["hello", "world", "no_match"]
  ])("rejects %s with actionable matching errors", async (base, oldText, code) => {
    await expect(materializeChangeSet(reader(base), edit(base, oldText))).rejects.toMatchObject({ code })
  })

  it("rejects overlaps and stale observations", async () => {
    const base = "abcde"
    await expect(materializeChangeSet(reader(base), { id: "overlap", changes: [{ path: "f", kind: "update", baseText: base, edits: [{ oldText: "abc", newText: "A" }, { oldText: "bcd", newText: "B" }] }] })).rejects.toMatchObject({ code: "overlapping_edits" })
    await expect(materializeChangeSet(reader("external"), edit(base, "abc"))).rejects.toMatchObject({ code: "stale_version" })
  })

  it("rejects missing or contradictory basis as input errors before reading", async () => {
    const unreadable = { readText: async () => { throw new Error("must not read") } }
    await expect(materializeChangeSet(unreadable, { id: "bad", changes: [{ path: "f", kind: "update", targetText: "new" }] })).rejects.toMatchObject({ code: "missing_basis" })
    await expect(planChangeSetApply(unreadable, { id: "bad", changes: [{ path: "f", kind: "update", baseText: "old", baseSha256: sha256Text("wrong"), targetText: "new" }] })).rejects.toMatchObject({ code: "invalid_input" })
  })

  it("bounds the materialized file even for a tiny patch", async () => {
    const base = "world" + "a".repeat(MAX_EDIT_FILE_BYTES)
    await expect(materializeChangeSet(reader(base), edit(base))).rejects.toMatchObject({ code: "materialized_limit" })
  })
})

it("identifies the failing edit in an atomic batch without echoing content", async () => {
  await expect(materializeChangeSet(reader("one two"), { id: "diagnostic", changes: [{ path: "f", kind: "update", baseSha256: sha256Text("one two"),
    edits: [{ oldText: "one", newText: "three" }, { oldText: "private-missing-text", newText: "four" }] }] }))
    .rejects.toMatchObject({ code: "no_match", path: "f", editIndex: 1, message: "Edit 2: oldText was not found; read the relevant lines again" })
})
