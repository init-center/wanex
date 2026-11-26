import { createServer } from "node:http"
import { mkdir, mkdtemp, readFile, realpath, rename, rm, stat, writeFile } from "node:fs/promises"
import { tmpdir } from "node:os"
import { basename, join } from "node:path"
import { afterEach, describe, expect, it, vi } from "vite-plus/test"
import type { ModelEndpoint } from "@wanex/protocol"
import { EnvSecretProvider, SecretResolver } from "@wanex/runtime/secrets"
import { createWorkspaceStore } from "@wanex/storage/workspace"
import { createAssistantHostHandle, startAssistantHostInternal, type StartedAssistantHost } from "../src/application/assistant.js"
import { createWorkspaceController } from "../src/workspace/controller.js"
import { createWorkspaceMutationTools } from "../src/workspace/mutation-tools.js"
import { createWorkspaceAccessStore } from "../src/workspace/access.js"
import { inspectWorkspaceRoot } from "../src/workspace/access-coordinator.js"
import { digest } from "../src/workspace/store.js"

const serviceBin = join(import.meta.dirname, `../../../target/debug/wanex-system-service${process.platform === "win32" ? ".exe" : ""}`)
const closers: (() => Promise<void>)[] = []
const directories: string[] = []
const providerRequests: string[] = []

afterEach(async () => {
  vi.restoreAllMocks()
  providerRequests.length = 0
  while (closers.length) await closers.pop()!()
  while (directories.length) await rm(directories.pop()!, { recursive: true, force: true })
})

describe("User-granted conversation folders", () => {
  it.each(["revoke", "downgrade"] as const)("groups exact directory grants and applies %s to every contributing grant", async action => {
    const path = await directory(), started = await start(undefined), sessionId = `ses_group_${action}`;
    const access = createWorkspaceAccessStore(started.runtime.storage, { hostId: "folders" });
    for (const [index, effects] of [["read"], ["read", "write", "create"], ["read", "write", "create", "remove"]].entries()) {
      await access.createUserGrant({ sessionId, actorId: "assistant-user", root: await inspectWorkspaceRoot(path, effects as ("read" | "write" | "create" | "remove")[]), idempotencyKey: `group-${index}` });
    }
    const folders = started.shell.workspaceFolders;
    const listing = await folders.listWorkspaceFolders({ sessionId });
    expect(listing.folders).toHaveLength(1);
    expect(listing.folders[0]?.access).toBe("read_write");
    const grantId = listing.folders[0]!.grantId;
    if (action === "revoke") await folders.revokeWorkspaceFolder({ sessionId, grantId, idempotencyKey: "remove-group" });
    else await folders.setWorkspaceFolderAccess({ sessionId, grantId, access: "read", idempotencyKey: "lock-group" });
    const active = await access.listGrants({ sessionId, state: "active" });
    expect(active.map(grant => grant.effects)).toEqual(action === "revoke" ? [] : [["read"]]);
    expect((await folders.listWorkspaceFolders({ sessionId })).folders).toHaveLength(action === "revoke" ? 0 : 1);
  });
  it("does not let a repeated removal of a revoked folder remove a newly authorized grant", async () => {
    const path = await directory(), started = await start(async () => path), sessionId = "ses_regrant_removal";
    const folders = started.shell.workspaceFolders;
    const before = await folders.grantWorkspaceFolder({ sessionId, access: "read_write", idempotencyKey: "original-folder" });
    const grantId = before.folders[0]!.grantId;
    const removal = { sessionId, grantId, idempotencyKey: "original-removal" };
    await folders.revokeWorkspaceFolder(removal);
    const after = await folders.grantWorkspaceFolder({ sessionId, access: "read_write", idempotencyKey: "new-folder" });
    expect(after.folders[0]?.grantId).not.toBe(grantId);
    await folders.revokeWorkspaceFolder(removal);
    expect((await folders.listWorkspaceFolders({ sessionId })).folders).toEqual(after.folders);
  });
  it("distinguishes same-name folders by canonical UI paths without widening Session authority", async () => {
    const parent = await directory()
    const left = join(parent, "work", "project")
    const right = join(parent, "archive", "project")
    await mkdir(left, { recursive: true })
    await mkdir(right, { recursive: true })
    const picker = { next: left }
    const started = await start(async () => picker.next)
    const folders = started.shell.workspaceFolders
    const first = await folders.grantWorkspaceFolder({ sessionId: "ses_paths", access: "read", idempotencyKey: "path-left" })
    picker.next = right
    const both = await folders.grantWorkspaceFolder({ sessionId: "ses_paths", access: "read", idempotencyKey: "path-right" })
    expect(both.folders).toEqual([
      { grantId: first.folders[0]!.grantId, name: "project", displayPath: await realpath(left), access: "read" },
      { grantId: expect.any(String), name: "project", displayPath: await realpath(right), access: "read" },
    ])
    expect((await folders.listWorkspaceFolders({ sessionId: "ses_unrelated" })).folders).toEqual([])
    await expect(folders.setWorkspaceFolderAccess({ sessionId: "ses_unrelated", grantId: first.folders[0]!.grantId, access: "read_write", idempotencyKey: "path-cross-session" })).rejects.toThrow("folder is not part of this conversation")
  })

  it("adds a folder to a new conversation, then reads, edits, revokes and reuses it with UI paths isolated from Provider results", async () => {
    const notes = await directory()
    await writeFile(join(notes, "todo.txt"), "draft\n")
    const picker: { next: string | undefined } = { next: notes }
    const started = await start(async () => picker.next)
    const folders = started.shell.workspaceFolders

    expect(await folders.listWorkspaceFolders()).toEqual({
      kind: "assistant.workspace-folders", available: true, canPick: true, folders: [], recent: [],
      permissions: {
        hostId: "folders",
        revision: null,
        preset: "workspace_edit",
        network: "selected_routes",
        allowedPresets: ["read_only", "workspace_edit"],
        reviewer: "user",
        enforcement: "library_guard",
        execution: {
          fileSystem: { mode: "workspace_write", scope: "authorized_roots", enforcement: "library_guard" },
          commands: { available: false, mode: "unavailable", scope: "selected_root", programPolicy: "unavailable", enforcement: "none" },
          network: { approval: "selected_routes", commandAccess: "denied" },
          approval: { reviewer: "user", outOfScope: "ask" },
        },
      }
    })

    // A new conversation has no Session yet; the first folder reserves one.
    const granted = await folders.grantWorkspaceFolder({ access: "read_write", idempotencyKey: "grant-notes" })
    expect(granted.folders).toEqual([{ grantId: expect.any(String), name: basename(notes), displayPath: await realpath(notes), access: "read_write" }])
    const sessionId = granted.sessionId!
    const grantId = granted.folders[0]!.grantId
    expect(await folders.grantWorkspaceFolder({ access: "read_write", idempotencyKey: "grant-notes" })).toEqual(granted)

    // The first message of the new conversation lands in the reserved Session.
    const listed = await submit(started, undefined, sessionId, call("workspace_list_folders", {}))
    expect(JSON.stringify(listed)).toContain(grantId)
    expect(JSON.stringify(listed)).not.toContain(await realpath(notes))

    await submit(started, sessionId, sessionId, call("workspace_apply_changeset", {
      changes: [{ grantId, path: "todo.txt", kind: "update", baseText: "draft\n", targetText: "final\n" }]
    }))
    expect(await readFile(join(notes, "todo.txt"), "utf8")).toBe("final\n")
    expect(JSON.stringify(await submit(started, sessionId, sessionId, call("workspace_read_text", { path: "todo.txt", grantId })))).toContain("final")

    // Removing the folder stops later Turns immediately.
    const revoked = await folders.revokeWorkspaceFolder({ sessionId, grantId, idempotencyKey: "remove-notes" })
    expect(revoked.folders).toEqual([])
    const denied = await submit(started, sessionId, sessionId, call("workspace_read_text", { path: "todo.txt", grantId }))
    expect(denied.map((execution) => execution.state)).toEqual(["failed"])

    // Another conversation can reuse the folder from Recents without a picker.
    const other = await folders.listWorkspaceFolders({ sessionId: "ses_other" })
    expect(other.folders).toEqual([])
    expect(other.recent).toEqual([{ recentRef: expect.any(String), name: basename(notes), access: "read_write" }])
    picker.next = undefined
    const reused = await folders.regrantWorkspaceFolder({ sessionId: "ses_other", recentRef: other.recent[0]!.recentRef, idempotencyKey: "reuse-notes" })
    expect(reused.folders).toHaveLength(1)
    expect(reused.recent).toEqual([])
    const otherRead = await submit(started, "ses_other", "ses_other", call("workspace_read_text", { path: "todo.txt", grantId: reused.folders[0]!.grantId }))
    expect(JSON.stringify(otherRead)).toContain("final")

    // A cancelled picker changes nothing.
    expect(await folders.grantWorkspaceFolder({ sessionId: "ses_other", access: "read", idempotencyKey: "cancelled" })).toEqual(reused)
  })

  it("keeps read-only folders read-only and fails closed without a trusted picker", async () => {
    const docs = await directory()
    await writeFile(join(docs, "readme.txt"), "docs\n")
    const started = await start(async () => docs)
    const granted = await started.shell.workspaceFolders.grantWorkspaceFolder({ sessionId: "ses_docs", access: "read", idempotencyKey: "grant-docs" })
    const grantId = granted.folders[0]!.grantId
    expect(granted.folders[0]!.access).toBe("read")
    const write = await submit(started, "ses_docs", "ses_docs", call("workspace_apply_changeset", {
      changes: [{ grantId, path: "readme.txt", kind: "update", baseText: "docs\n", targetText: "changed\n" }]
    }))
    expect(write.map((execution) => execution.state)).toEqual(["failed"])
    expect(await readFile(join(docs, "readme.txt"), "utf8")).toBe("docs\n")

    const headless = await start(undefined)
    const listing = await headless.shell.workspaceFolders.listWorkspaceFolders()
    expect(listing).toMatchObject({ available: true, canPick: false })
    await expect(headless.shell.workspaceFolders.grantWorkspaceFolder({ sessionId: "ses_x", access: "read", idempotencyKey: "x" }))
      .rejects.toThrow("cannot open a folder picker")
  })

  it("separates workspace scope from conversation modification policy and folder read-only locks", async () => {
    const notes = await directory()
    await writeFile(join(notes, "todo.txt"), "draft\n")
    const started = await start(async () => notes)
    const folders = started.shell.workspaceFolders
    const sessionId = "ses_policy"
    const readOnly = await folders.configureWorkspacePermissions({
      sessionId,
      hostId: "folders",
      expectedRevision: null,
      preset: "read_only"
    })
    expect(readOnly.permissions).toMatchObject({ preset: "read_only" })

    // Scope is independent from the current write policy.
    const granted = await folders.grantWorkspaceFolder({
      sessionId,
      access: "read_write",
      idempotencyKey: "scope-under-read-only"
    })
    expect(granted.folders[0]).toMatchObject({ access: "read_write" })
    const denied = await submit(started, sessionId, sessionId, call("workspace_apply_changeset", {
      changes: [{ grantId: granted.folders[0]!.grantId, path: "todo.txt", kind: "update", baseText: "draft\n", targetText: "blocked\n" }]
    }))
    expect(denied.map((execution) => execution.state)).toEqual(["denied"])
    expect(await readFile(join(notes, "todo.txt"), "utf8")).toBe("draft\n")

    const editable = await folders.configureWorkspacePermissions({
      sessionId,
      hostId: "folders",
      expectedRevision: granted.permissions!.revision,
      preset: "workspace_edit"
    })
    expect(editable.permissions).toMatchObject({ preset: "workspace_edit" })
    await submit(started, sessionId, sessionId, call("workspace_apply_changeset", {
      changes: [{ grantId: granted.folders[0]!.grantId, path: "todo.txt", kind: "update", baseText: "draft\n", targetText: "edited\n" }]
    }))
    expect(await readFile(join(notes, "todo.txt"), "utf8")).toBe("edited\n")

    const locked = await folders.setWorkspaceFolderAccess({
      sessionId,
      grantId: granted.folders[0]!.grantId,
      access: "read",
      idempotencyKey: "lock-reference-folder"
    })
    expect(locked.folders[0]).toMatchObject({ access: "read" })
    const lockedWrite = await submit(started, sessionId, sessionId, call("workspace_apply_changeset", {
      changes: [{ grantId: locked.folders[0]!.grantId, path: "todo.txt", kind: "update", baseText: "edited\n", targetText: "must-not-write\n" }]
    }))
    expect(lockedWrite.map((execution) => execution.state)).toEqual(["failed"])
    expect(await readFile(join(notes, "todo.txt"), "utf8")).toBe("edited\n")
  })

  it("promotes a request-granted read folder to an explicit writable user grant", async () => {
    const downloads = await directory()
    await writeFile(join(downloads, "image.txt"), "pixels\n")
    const started = await start(async () => undefined)
    const sessionId = "ses_promote"
    await submit(started, sessionId, sessionId, "inspect the image")
    const turn = (await started.runtime.storage.listSessionTurns({ sessionId }))[0]!
    const input = (await started.runtime.storage.listSessionInputs({ sessionId }))
      .find((candidate) => candidate.id === turn.primaryInputId)!
    const access = createWorkspaceAccessStore(started.runtime.storage, { hostId: "folders" })
    const request = await access.createRequest({
      id: "waccess_promote", hostId: "folders", principalId: input.principalId, sessionId,
      turnId: turn.id, scope: "session", root: await inspectWorkspaceRoot(downloads, ["read"]),
      reason: "inspect the image", idempotencyKey: "request-read-folder",
      expiresAt: Date.now() + 60_000, now: Date.now()
    })
    const decision = await access.decideRequest({
      requestId: request.id, expectedRevision: request.revision, actorId: input.principalId,
      decision: "approve", reason: "approved", idempotencyKey: "approve-read-folder", now: Date.now()
    })
    const granted = decision.grant!
    expect(await started.shell.workspaceFolders.listWorkspaceFolders({ sessionId }))
      .toMatchObject({ folders: [{ grantId: granted.id, name: basename(downloads), access: "read" }] })

    const writable = await started.shell.workspaceFolders.setWorkspaceFolderAccess({
      sessionId, grantId: granted.id, access: "read_write", idempotencyKey: "allow-folder-modify"
    })
    expect(writable.folders).toEqual([{
      grantId: expect.any(String), name: basename(downloads), displayPath: await realpath(downloads), access: "read_write"
    }])
    expect(writable.folders[0]!.grantId).not.toBe(granted.id)
    expect((await access.getGrant(writable.folders[0]!.grantId))?.requestId).toBeUndefined()

    await submit(started, sessionId, sessionId, call("workspace_apply_changeset", {
      changes: [{
        grantId: writable.folders[0]!.grantId, path: "image.txt", kind: "update",
        baseText: "pixels\n", targetText: "edited pixels\n"
      }]
    }))
    expect(await readFile(join(downloads, "image.txt"), "utf8")).toBe("edited pixels\n")
  })

  it.each([false, true])("keeps old change review reachable after editing history and protects later edits (conflict=%s)", async conflict => {
    const { started, notes, reference, sourceTurnId } = await reviewFixture()
    const sessionId = reference.sessionId
    const history = await started.shell.readSessionTranscript({ sessionId })
    if (history.kind !== "assistant.session-transcript.found") throw new Error("missing history")
    const source = history.transcript.rows.find(row => row.editSource !== undefined)!
    const beforeTools = await started.runtime.storage.listToolExecutions({ turnId: sourceTurnId })
    const result = await started.shell.submitConversationOperation({ sessionId, text: "Explain the existing file", idempotencyKey: "edit-file-question", edit: {
      ...source.editSource!, expectedHistoryRevision: history.transcript.history!.revision!
    } })
    if (result.kind !== "assistant.conversation-operation.found") throw new Error(JSON.stringify(result))
    const replacement = (await started.runtime.storage.listSessionTurns({ sessionId })).at(-1)!
    await expect.poll(async () => (await started.runtime.storage.getSessionTurn(replacement.id))?.state, { timeout: 10_000 }).toBe("succeeded")
    expect(await readFile(join(notes, "todo.txt"), "utf8")).toBe("final\n")
    const old = await started.shell.readSessionTranscript({ sessionId, includeSuperseded: true })
    if (old.kind !== "assistant.session-transcript.found") throw new Error("missing replaced records")
    expect(old.transcript.rows.filter(row => row.superseded).flatMap(row => row.workspaceChanges ?? [])).toContainEqual(expect.objectContaining({ changeRef: reference.changeRef, actions: ["undo"] }))
    if (conflict) await writeFile(join(notes, "todo.txt"), "manual changes\n")
    const undone = await started.workspace!.review.undoChange({ ...reference, idempotencyKey: "undo-after-edit" })
    expect(undone.outcome).toBe(conflict ? "conflicted" : "applied")
    expect(await readFile(join(notes, "todo.txt"), "utf8")).toBe(conflict ? "manual changes\n" : "draft\n")
    expect(await started.runtime.storage.listToolExecutions({ turnId: sourceTurnId })).toEqual(beforeTools)
  })

  it("tells the replacement provider the exact retained file and live undo status without repeating or exposing old bodies", async () => {
    const { started, notes, reference, grantId } = await reviewFixture()
    const sessionId = reference.sessionId
    const history = await started.shell.readSessionTranscript({ sessionId })
    if (history.kind !== "assistant.session-transcript.found") throw new Error("missing history")
    const source = history.transcript.rows.find(row => row.editSource !== undefined)!
    await started.shell.submitConversationOperation({ sessionId, text: "Explain what already exists", idempotencyKey: "edit-with-effects", edit: {
      ...source.editSource!, expectedHistoryRevision: history.transcript.history!.revision!
    } })
    await expect.poll(async () => (await started.runtime.storage.listSessionTurns({ sessionId })).at(-1)?.state, { timeout: 10_000 }).toBe("succeeded")
    const captured = () => {
      const body = JSON.parse(providerRequests.at(-1)!) as { messages: { role: string; content: string }[] }
      const message = body.messages.find(message => message.role === "system" && typeof message.content === "string" && message.content.includes("These are historical operation records"))!
      return JSON.parse(message.content.slice(message.content.indexOf("\n") + 1)) as { operations: { state: string; effects: string; changes?: { status: string; files: { target: { grantId: string; path: string } }[] }[] }[] }
    }
    expect(captured()).toMatchObject({ currentState: "not_checked", operations: [{ state: "succeeded", effects: "recorded_file_changes", changes: [{ status: "applied", files: [{ target: { grantId, path: "todo.txt" }, kind: "update" }] }] }] })
    expect(providerRequests.at(-1)).not.toContain("final\\n")
    expect(providerRequests.at(-1)).not.toContain("draft\\n")
    expect(await readFile(join(notes, "todo.txt"), "utf8")).toBe("final\n")
    const beforeRepeat = (await stat(join(notes, "todo.txt"))).mtimeMs
    const repeated = await submit(started, sessionId, sessionId, call("workspace_apply_changeset", {
      changes: [{ grantId, path: "todo.txt", kind: "update", baseText: "draft\n", targetText: "final\n" }]
    }))
    expect(JSON.stringify(repeated[0]!.content)).toContain('"status":"already_applied"')
    expect((await stat(join(notes, "todo.txt"))).mtimeMs).toBe(beforeRepeat)
    const stale = await submit(started, sessionId, sessionId, call("workspace_apply_changeset", {
      changes: [{ grantId, path: "todo.txt", kind: "update", baseText: "draft\n", targetText: "duplicate append\n" }]
    }))
    expect(stale).toMatchObject([{ state: "failed" }])
    expect(await readFile(join(notes, "todo.txt"), "utf8")).toBe("final\n")
    await started.workspace!.review.undoChange({ ...reference, idempotencyKey: "undo-retained" })
    await submit(started, sessionId, sessionId, call("workspace_review_retained_operations", {}))
    expect(captured().operations[0]!.changes?.[0]?.status).toBe("undone")
    expect(await readFile(join(notes, "todo.txt"), "utf8")).toBe("draft\n")
    await started.shell.workspaceFolders.revokeWorkspaceFolder({ sessionId, grantId, idempotencyKey: "revoke-retained" })
    await submit(started, sessionId, sessionId, "Explain without folder access")
    expect(captured().operations[0]).toMatchObject({ details: "unavailable", effects: "unknown" })
    expect(captured().operations[0]!.changes).toBeUndefined()
    // Previously delivered tool responses remain immutable history; the fresh
    // retained-effects projection must not republish revoked target details.
    expect(JSON.stringify(captured())).not.toContain("todo.txt")
  })

  it.each(["undo", "reapply"] as const)("rejects review %s after a granted directory is replaced, even with matching file content", async (operation) => {
    const fixture = await reviewFixture()
    const { started, notes, reference } = fixture
    if (operation === "reapply") {
      await expect(started.workspace!.review.undoChange({ ...reference, idempotencyKey: "prepare-undo" }))
        .resolves.toMatchObject({ outcome: "applied" })
    }
    const current = operation === "undo" ? "final\n" : "draft\n"
    const original = join(fixture.parent, "original-notes")
    await rename(notes, original)
    await mkdir(notes)
    await writeFile(join(notes, "todo.txt"), current)

    const mutate = operation === "undo"
      ? started.workspace!.review.undoChange.bind(started.workspace!.review)
      : started.workspace!.review.reapplyChange.bind(started.workspace!.review)
    await expect(mutate({ ...reference, idempotencyKey: "stale-review" })).rejects.toThrow("unavailable")
    expect(await started.workspace!.review.readChange(reference)).toMatchObject({ available: false, actions: [] })
    expect(await readFile(join(original, "todo.txt"), "utf8")).toBe(current)
    expect(await readFile(join(notes, "todo.txt"), "utf8")).toBe(current)
  })

  it.each(["undo", "reapply"] as const)("rejects review %s when the original grant expires before reconciliation", async (operation) => {
    const expiresAt = Date.now() + 60_000
    const { started, notes, reference, grantId } = await reviewFixture(expiresAt)
    if (operation === "reapply") {
      await expect(started.workspace!.review.undoChange({ ...reference, idempotencyKey: "prepare-undo" }))
        .resolves.toMatchObject({ outcome: "applied" })
    }
    const access = createWorkspaceAccessStore(started.runtime.storage, { hostId: "folders" })
    expect(await access.getGrant(grantId)).toMatchObject({ state: "active", expiresAt })
    const clock = vi.spyOn(Date, "now").mockReturnValue(expiresAt)
    try {
      const mutate = operation === "undo"
        ? started.workspace!.review.undoChange.bind(started.workspace!.review)
        : started.workspace!.review.reapplyChange.bind(started.workspace!.review)
      await expect(mutate({ ...reference, idempotencyKey: "expired-review" })).rejects.toThrow("unavailable")
      expect(await started.workspace!.review.readChange(reference)).toMatchObject({ available: false, actions: [] })
      expect(await access.getGrant(grantId)).toMatchObject({ state: "active", expiresAt })
      expect(await readFile(join(notes, "todo.txt"), "utf8")).toBe(operation === "undo" ? "final\n" : "draft\n")
    } finally { clock.mockRestore() }
  })

  it("keeps historical change content but denies undo after the user removes the folder", async () => {
    const { started, notes, reference, grantId } = await reviewFixture()
    await started.shell.workspaceFolders.revokeWorkspaceFolder({ sessionId: reference.sessionId, grantId, idempotencyKey: "revoke-review" })
    expect(await started.workspace!.review.readChange(reference)).toMatchObject({
      available: false, actions: [], files: [{ path: "todo.txt", before: { text: "draft\n" }, after: { text: "final\n" } }]
    })
    await expect(started.workspace!.review.undoChange({ ...reference, idempotencyKey: "revoked-review" }))
      .rejects.toThrow("unavailable")
    expect(await readFile(join(notes, "todo.txt"), "utf8")).toBe("final\n")
  })

  it("does not substitute a later valid grant for the original change's directory", async () => {
    const { started, parent, notes, reference, grantId } = await reviewFixture()
    await rename(notes, join(parent, "original-notes"))
    await mkdir(notes)
    await writeFile(join(notes, "todo.txt"), "final\n")
    const access = createWorkspaceAccessStore(started.runtime.storage, { hostId: "folders" })
    // Put the replacement first in the persisted key order to expose a root-list lookup.
    const idempotencyKey = Array.from({ length: 256 }, (_, index) => `replacement-${index}`).find((idempotency) =>
      digest(`wgrant_${digest({ kind: "user", hostId: "folders", sessionId: reference.sessionId, idempotency }).slice(0, 48)}`) < digest(grantId)
    )
    expect(idempotencyKey).toBeDefined()
    const replacement = await access.createUserGrant({
      sessionId: reference.sessionId, actorId: "assistant-user", idempotencyKey: idempotencyKey!,
      root: await inspectWorkspaceRoot(notes, ["read", "write", "create", "remove"])
    })
    expect((await access.listGrants({ sessionId: reference.sessionId }))[0]!.id).toBe(replacement.id)
    await expect(started.workspace!.review.undoChange({ ...reference, idempotencyKey: "replacement-review" }))
      .rejects.toThrow("unavailable")
    expect(await started.workspace!.review.readChange(reference)).toMatchObject({ available: false, actions: [] })
    expect(await readFile(join(parent, "original-notes", "todo.txt"), "utf8")).toBe("final\n")
    expect(await readFile(join(notes, "todo.txt"), "utf8")).toBe("final\n")

    await submit(started, reference.sessionId, reference.sessionId, call("workspace_apply_changeset", {
      changes: [{ grantId: replacement.id, path: "todo.txt", kind: "update", baseText: "final\n", targetText: "new authorized edit\n" }]
    }))
    expect(await readFile(join(notes, "todo.txt"), "utf8")).toBe("new authorized edit\n")
    expect(await readFile(join(parent, "original-notes", "todo.txt"), "utf8")).toBe("final\n")
  })

  it("searches files only inside active session folder grants while skipping vendor dirs and escaping symlinks", async () => {
    const parent = await directory()
    const repoA = join(parent, "alpha")
    const repoB = join(parent, "beta")
    const outside = await directory()
    await mkdir(join(repoA, "src"), { recursive: true })
    await mkdir(join(repoA, "node_modules", "pkg"), { recursive: true })
    await mkdir(join(repoB, "docs"), { recursive: true })
    await writeFile(join(repoA, "src", "usage.tsx"), "export {};\n")
    await writeFile(join(repoA, "node_modules", "pkg", "usage.js"), "module.exports = {};\n")
    await writeFile(join(outside, "usage-secret.txt"), "nope\n")
    await writeFile(join(repoB, "docs", "usage-guide.md"), "# Guide\n")
    const { symlink } = await import("node:fs/promises")
    await symlink(join(outside, "usage-secret.txt"), join(repoA, "src", "escape-usage.txt"))

    const picks = [repoA, repoB]
    const started = await start(async () => picks.shift())
    const sessionId = "ses_file_mentions"

    const empty = await started.shell.workspaceFolders.searchWorkspaceFiles({ sessionId, query: "usage" })
    expect(empty.hits).toEqual([])

    await started.shell.workspaceFolders.grantWorkspaceFolder({
      sessionId, access: "read", idempotencyKey: "grant-alpha"
    })
    const single = await started.shell.workspaceFolders.searchWorkspaceFiles({ sessionId, query: "usage" })
    expect(single.hits.map((hit) => hit.insertPath)).toEqual(["src/usage.tsx"])

    await started.shell.workspaceFolders.grantWorkspaceFolder({
      sessionId, access: "read", idempotencyKey: "grant-beta"
    })
    const multi = await started.shell.workspaceFolders.searchWorkspaceFiles({ sessionId, query: "usage" })
    expect(multi.hits.map((hit) => hit.insertPath)).toEqual([
      "alpha/src/usage.tsx",
      "beta/docs/usage-guide.md"
    ])
  })

  it("forks a conversation with independent workspace folder inheritance and revocation isolation", async () => {
    const parent = await directory()
    const repo = join(parent, "project")
    await mkdir(repo, { recursive: true })
    await writeFile(join(repo, "README.md"), "# Project\n")
    const started = await start(async () => repo)
    const sourceSessionId = "ses_fork_host"

    const granted = await started.shell.workspaceFolders.grantWorkspaceFolder({
      sessionId: sourceSessionId,
      access: "read_write",
      idempotencyKey: "grant-fork-src"
    })
    const sourceGrantId = granted.folders[0]!.grantId
    await submit(started, sourceSessionId, sourceSessionId, "Plan the refactor")
    await submit(started, sourceSessionId, sourceSessionId, "Second follow-up")

    const sourceTranscript = await started.shell.readSessionTranscript({ sessionId: sourceSessionId })
    expect(sourceTranscript.kind).toBe("assistant.session-transcript.found")
    if (sourceTranscript.kind !== "assistant.session-transcript.found") throw new Error("missing transcript")
    const assistantRows = sourceTranscript.transcript.rows.filter((row) => row.role === "assistant")
    expect(assistantRows).toHaveLength(2)
    const firstCursor = assistantRows[0]!.forkSource?.cursor
    expect(firstCursor).toBeDefined()

    // Fork at first assistant reply with read-only folder downgrade
    const readFork = await started.shell.forkSession({
      sessionId: sourceSessionId,
      cursor: firstCursor!,
      inheritWorkspaceFolders: "read",
      idempotencyKey: "fork-read-only"
    })
    expect(readFork.kind).toBe("assistant.session.forked")
    expect(readFork.copiedMessageCount).toBe(2)
    expect(readFork.inheritedFolderCount).toBe(1)
    expect(readFork.session.forkedFromSessionId).toBe(sourceSessionId)

    const readForkFolders = await started.shell.workspaceFolders.listWorkspaceFolders({
      sessionId: readFork.session.sessionId
    })
    expect(readForkFolders.folders).toHaveLength(1)
    expect(readForkFolders.folders[0]!.access).toBe("read")
    expect(readForkFolders.folders[0]!.grantId).not.toBe(sourceGrantId)

    // Fork with "same" access preserves read_write as an independent grant
    const sameFork = await started.shell.forkSession({
      sessionId: sourceSessionId,
      inheritWorkspaceFolders: "same",
      idempotencyKey: "fork-same-access"
    })
    expect(sameFork.copiedMessageCount).toBe(4)
    const sameForkFolders = await started.shell.workspaceFolders.listWorkspaceFolders({
      sessionId: sameFork.session.sessionId
    })
    expect(sameForkFolders.folders).toHaveLength(1)
    expect(sameForkFolders.folders[0]!.access).toBe("read_write")
    expect(sameForkFolders.folders[0]!.grantId).not.toBe(sourceGrantId)

    // Revoking source folder does NOT affect forked sessions' independent grants
    await started.shell.workspaceFolders.revokeWorkspaceFolder({
      sessionId: sourceSessionId,
      grantId: sourceGrantId,
      idempotencyKey: "revoke-source-after-fork"
    })
    const stillActive = await started.shell.workspaceFolders.listWorkspaceFolders({
      sessionId: readFork.session.sessionId
    })
    expect(stillActive.folders).toHaveLength(1)

    // Transcript lineage projection: source message carries branch link, forked boundary row carries forkOrigin
    const updatedSource = await started.shell.readSessionTranscript({ sessionId: sourceSessionId })
    if (updatedSource.kind !== "assistant.session-transcript.found") throw new Error("missing source")
    const firstAssistantUpdated = updatedSource.transcript.rows.find((row) => row.id === assistantRows[0]!.id)
    expect(firstAssistantUpdated?.branches?.map((b) => b.sessionId)).toEqual([readFork.session.sessionId])

    const forkedTranscript = await started.shell.readSessionTranscript({ sessionId: readFork.session.sessionId })
    if (forkedTranscript.kind !== "assistant.session-transcript.found") throw new Error("missing fork")
    expect(forkedTranscript.transcript.history?.fork?.sourceSessionId).toBe(sourceSessionId)
    expect(forkedTranscript.transcript.rows.at(-1)?.forkOrigin?.sourceSessionId).toBe(sourceSessionId)
  })
})

async function reviewFixture(expiresAt?: number) {
  const parent = await directory()
  const notes = join(parent, "notes")
  await mkdir(notes)
  await writeFile(join(notes, "todo.txt"), "draft\n")
  const started = await start(async () => notes)
  const sessionId = "ses_review"
  let grantId: string
  if (expiresAt === undefined) {
    const granted = await started.shell.workspaceFolders.grantWorkspaceFolder({ sessionId, access: "read_write", idempotencyKey: "grant-review" })
    grantId = granted.folders[0]!.grantId
  } else {
    await submit(started, sessionId, sessionId, "hello")
    const turn = (await started.runtime.storage.listSessionTurns({ sessionId }))[0]!
    const input = (await started.runtime.storage.listSessionInputs({ sessionId })).find((candidate) => candidate.id === turn.primaryInputId)!
    const access = createWorkspaceAccessStore(started.runtime.storage, { hostId: "folders" })
    const request = await access.createRequest({
      id: "waccess_review", hostId: "folders", principalId: input.principalId, sessionId,
      turnId: turn.id,
      scope: "session", root: await inspectWorkspaceRoot(notes, ["read", "write", "create", "remove"]),
      reason: "review expiry regression", idempotencyKey: "review-request", expiresAt, now: Date.now()
    })
    const decision = await access.decideRequest({
      requestId: request.id, expectedRevision: request.revision, actorId: input.principalId,
      decision: "approve", reason: "approved", idempotencyKey: "review-approved", now: Date.now()
    })
    grantId = decision.grant!.id
  }
  const executions = await submit(started, sessionId, sessionId, call("workspace_apply_changeset", {
    changes: [{ grantId, path: "todo.txt", kind: "update", baseText: "draft\n", targetText: "final\n" }]
  }))
  expect(await readFile(join(notes, "todo.txt"), "utf8")).toBe("final\n")
  const execution = executions[0]!
  const entries = await started.workspace!.review.listChanges({ sessionId, toolCalls: [{
    key: "review", turnId: execution.turnId, sourceMessageId: execution.sourceMessageId,
    toolCallId: execution.toolCallId, toolName: execution.toolName
  }] })
  expect(entries[0]!.changes).toHaveLength(1)
  const reference = { sessionId, changeRef: entries[0]!.changes[0]!.changeRef }
  expect(await started.workspace!.review.readChange(reference)).toMatchObject({ available: true, actions: ["undo"] })
  return { started, parent, notes, reference, grantId, sourceTurnId: execution.turnId }
}

function call(name: string, input: unknown): string {
  return `CALL:${JSON.stringify({ name, input })}`
}

async function start(selectDirectory: (() => Promise<string | undefined>) | undefined): Promise<StartedAssistantHost> {
  const storeDir = await directory()
  const endpoint = await providerFixture()
  const started = await startAssistantHostInternal({
    storage: { kind: "store-dir", storeDir }, serviceBin, modelEndpoint: endpoint,
    secretResolver: new SecretResolver([new EnvSecretProvider({ WORKSPACE_TEST_KEY: "test-only" })]),
    workspace: { hostId: "folders", ...(selectDirectory === undefined ? {} : { selectDirectory }) }
  }, {
    create: async ({ runtime, workspace, serviceBin: configuredServiceBin }) =>
      await createWorkspaceController(runtime.storage, workspace, {
        serviceBin: configuredServiceBin,
        workspaceStore: createWorkspaceStore(runtime.transport),
        createMutationTools: (context) => createWorkspaceMutationTools(context)
      })
  })
  const handle = createAssistantHostHandle(started)
  closers.push(() => handle.close())
  return started
}

/** Submits one message and returns the Turn's Tool executions once it settles. */
async function submit(started: StartedAssistantHost, requestedSessionId: string | undefined, sessionId: string, text: string) {
  const before = await started.runtime.storage.listSessionTurns({ sessionId })
  const submission = await started.shell.submitConversationOperation({
    ...(requestedSessionId === undefined ? {} : { sessionId: requestedSessionId }), text
  })
  if (submission.kind.includes("rejected")) throw new Error(JSON.stringify(submission))
  await expect.poll(async () => (await started.runtime.storage.listSessionTurns({ sessionId })).length).toBe(before.length + 1)
  const turn = (await started.runtime.storage.listSessionTurns({ sessionId })).at(-1)!
  await expect.poll(async () => (await started.runtime.storage.getSessionTurn(turn.id))?.state, { timeout: 10_000 }).toBe("succeeded")
  return await started.runtime.storage.listToolExecutions({ turnId: turn.id })
}

async function directory(): Promise<string> {
  const path = await mkdtemp(join(tmpdir(), "wanex-workspace-folders-"))
  directories.push(path)
  return path
}

async function providerFixture(): Promise<ModelEndpoint> {
  const server = createServer(async (request, response) => {
    const chunks = []
    for await (const chunk of request) chunks.push(Buffer.from(chunk))
    const body = JSON.parse(Buffer.concat(chunks).toString("utf8")) as { messages: { role: string; content: string }[] }
    providerRequests.push(JSON.stringify(body))
    const index = body.messages.map((message) => message.role).lastIndexOf("user")
    const text = body.messages[index]?.content ?? ""
    const hasResults = body.messages.slice(index + 1).some((message) => message.role === "tool")
    const call = text.startsWith("CALL:") ? JSON.parse(text.slice(5)) as { name: string; input: unknown } : undefined
    const delta = call !== undefined && !hasResults
      ? { tool_calls: [{ index: 0, id: "folder_call", type: "function", function: { name: call.name, arguments: JSON.stringify(call.input) } }] }
      : { content: "done" }
    response.writeHead(200, { "content-type": "text/event-stream" })
    response.end(`data: ${JSON.stringify({ choices: [{ index: 0, delta, finish_reason: null }] })}\n\ndata: ${JSON.stringify({ choices: [{ index: 0, delta: {}, finish_reason: "tool_calls" in delta ? "tool_calls" : "stop" }] })}\n\ndata: [DONE]\n\n`)
  })
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve))
  closers.push(() => new Promise<void>((resolve, reject) => { server.close((error) => error ? reject(error) : resolve()); server.closeAllConnections() }))
  const address = server.address()
  if (address === null || typeof address === "string") throw new Error("provider did not start")
  return {
    id: "folders-provider", connection: { id: "folders-provider", providerId: "openai-compatible", baseUrl: `http://127.0.0.1:${address.port}/v1`, secretRef: "env://WORKSPACE_TEST_KEY" },
    protocol: { id: "openai-chat-completions" },
    model: { id: "folders-model", operations: ["conversation"], inputModalities: ["text"], outputModalities: ["text"], features: ["tool_calling"], catalog: { source: "custom", catalogId: "test.folders", revision: "1" } }
  }
}
