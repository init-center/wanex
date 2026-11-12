import { expect, it } from "vite-plus/test"
import type { QueryEventsInput, RuntimeEvent } from "@wanex/protocol"
import { FakeProviderAdapter, type ProviderAdapter, type ProviderEvent } from "../src/provider/index.js"
import { consumeAccountedTextProviderStream, readProviderCallRecords } from "../src/provider/accounting.js"

function ledger() {
  const events: RuntimeEvent[] = []
  let pages = 0
  return {
    events, get pages() { return pages },
    async appendEvent(event: RuntimeEvent) { events.push(event) },
    async queryEvents(query: QueryEventsInput) {
      pages++
      return events.filter(event => event.type === query.type &&
        Object.entries(query.scope ?? {}).every(([key, value]) => event.scope[key as keyof RuntimeEvent["scope"]] === value) &&
        (!query.after || event.occurredAt > query.after.occurredAt || event.occurredAt === query.after.occurredAt && event.id > query.after.eventId))
        .sort((a, b) => a.occurredAt - b.occurredAt || a.id.localeCompare(b.id))
        .slice(0, query.limit)
    },
  }
}
function provider(events: ProviderEvent[], dispatched = () => {}) : ProviderAdapter {
  const base = new FakeProviderAdapter({ responseText: "unused" })
  return { ...base, buildReplayMessages: messages => base.buildReplayMessages(messages), async *stream() { dispatched(); yield* events } }
}
const scope = { sessionId: "session", turnId: "turn" }
it("persists numeric-only usage snapshots once per physical request, including failures and unknown usage", async () => {
  const store = ledger()
  const run = (events: ProviderEvent[]) => consumeAccountedTextProviderStream({
    provider: provider(events), request: { messages: [{ role: "user", content: [{ id: "question", type: "text", text: "PRIVATE_PROMPT" }] }] },
    accounting: { store, scope, purpose: "goal_verification", operationId: "batch" },
  })
  await run([
    { type: "text_delta", partId: "answer", delta: "PRIVATE_ANSWER" },
    { type: "usage", usage: { inputTokens: 100, outputTokens: 2, metadata: { secret: "PRIVATE_METADATA" } } },
    { type: "usage", usage: { inputTokens: 100, outputTokens: 10, cacheReadTokens: 80 } },
    { type: "finish", reason: "stop" },
  ])
  await expect(run([
    { type: "usage", usage: { inputTokens: 40, outputTokens: 3 } },
    { type: "text_delta", partId: "partial", delta: "PRIVATE_PARTIAL" },
  ])).rejects.toThrow()
  await run([{ type: "finish", reason: "stop" }])
  const records = await readProviderCallRecords(store, scope)
  expect(records).toHaveLength(3)
  expect(records.map(record => record.state).sort()).toEqual(["completed", "completed", "failed"])
  expect(records.map(record => record.counts)).toEqual(expect.arrayContaining([
    { inputTokens: 100, outputTokens: 10, cacheReadTokens: 80 }, { inputTokens: 40, outputTokens: 3 }, {},
  ]))
  expect(await readProviderCallRecords(store, scope)).toEqual(records)
  expect(await readProviderCallRecords(store, { sessionId: "foreign" })).toEqual([])
  expect(JSON.stringify(store.events)).not.toMatch(/PRIVATE|messages|delta|secret/)
})

it("does not dispatch when the initial accounting checkpoint cannot be persisted", async () => {
  let dispatched = false
  await expect(consumeAccountedTextProviderStream({ provider: provider([], () => { dispatched = true }), request: { messages: [] },
    accounting: { scope, purpose: "side_query", store: { async appendEvent() { throw new Error("storage unavailable") } } },
  })).rejects.toThrow("storage unavailable")
  expect(dispatched).toBe(false)
})

it("reads all pages, folds by sequence despite event ordering, and retains interrupted calls", async () => {
  const store = ledger()
  await consumeAccountedTextProviderStream({ provider: provider([{ type: "finish", reason: "stop" }]), request: { messages: [] },
    accounting: { scope, purpose: "side_query", store } })
  const template = store.events[0]!
  store.events.length = 0
  for (let index = 0; index < 1002; index++) store.events.push({ ...template, id: `evt_${String(index).padStart(5, "0")}`, occurredAt: 1,
    payload: { ...template.payload as object, callId: `call_${index}`, sequence: 1 } })
  store.events.push({ ...template, id: "evt_final", occurredAt: 2, payload: {
    ...template.payload as object, callId: "call_0", sequence: 3, state: "completed", finishedAt: 2, counts: { inputTokens: 9, outputTokens: 1 },
  } }, { ...template, id: "evt_old", occurredAt: 3, payload: { ...template.payload as object, callId: "call_0", sequence: 2 } })
  const records = await readProviderCallRecords(store, scope)
  expect(store.pages).toBe(2)
  expect(records).toHaveLength(1002)
  expect(records.find(record => record.callId === "call_0")).toMatchObject({ state: "completed", counts: { inputTokens: 9, outputTokens: 1 } })
  expect(records.filter(record => record.state === "started")).toHaveLength(1001)
})
