import { expect, it, vi } from "vite-plus/test"
import type { ResourceRecord } from "@wanex/protocol"
import { prepareConversationAttachment } from "../src/attachments/service.js"
import { createState, createStateCoordinator } from "../src/state/assistant.js"

it("cannot publish an attachment read before a queued conversation deletion", async () => {
  const resource: ResourceRecord = {
    id: "shared-upload", logicalPath: "resources/document/example", kind: "document",
    origin: "user_upload", state: "available", sizeBytes: 5, sha256: "a".repeat(64),
    createdAt: 1, updatedAt: 1
  }
  const save = vi.fn(async () => {})
  const state = createStateCoordinator({
    state: createState(undefined, undefined),
    store: { load: async () => ({ found: false }), save }
  })
  let available = true
  const readResource = vi.fn(async () => available ? resource : null)
  const held = deferred()
  const started = deferred()
  const deletion = state.mutate(async () => {
    started.resolve()
    await held.promise
    available = false
    return { value: undefined }
  })
  await started.promise
  const prepare = prepareConversationAttachment({
    backend: { commands: { readResource } }, state, input: { resourceId: resource.id }
  })
  const outcome = prepare.then(value => ({ value }), error => ({ error }))
  const readsDuringDelete = readResource.mock.calls.length
  held.resolve()
  await deletion
  expect(readsDuringDelete).toBe(0)
  expect(await outcome).toMatchObject({ error: new Error("attachment resource was not found") })
  expect(readResource).toHaveBeenCalledOnce()
  expect(save).not.toHaveBeenCalled()
  expect(state.state.conversationAttachmentDrafts).toEqual({})
})


function deferred() {
  let resolve!: () => void
  const promise = new Promise<void>(done => { resolve = done })
  return { promise, resolve }
}
