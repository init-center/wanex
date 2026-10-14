import { expect, it } from 'vitest'
import { workspacePrompt, workspaceReply } from '../scripts/workspace-fixture.mjs'
import { assertRelaunchJourneyFixtureRequests } from '../scripts/proof.mjs'

const folders = [
  { name: 'project-b', grantId: 'actual-b', access: 'read_write' },
  { name: 'project-a', grantId: 'actual-a', access: 'read_write' },
]
const result = (id, value) => ({ role: 'tool', tool_call_id: `desktop-workspace-${id}`, content: JSON.stringify([{ type: 'json', value }]) })
const request = (...results) => ({
  messages: [{ role: 'user', content: workspacePrompt }, ...results],
  tools: ['workspace_list_folders', 'workspace_apply_changeset'].map(name => ({ type: 'function', function: { name } })),
})

it('uses real folder results and refuses missing, duplicate or read-only grants', () => {
  expect(workspaceReply(request())).toMatchObject({ phase: 'folders' })
  const reply = workspaceReply(request(result('folders', { folders })))
  expect(JSON.parse(reply.delta.tool_calls[0].function.arguments).changes.map(change => change.grantId)).toEqual(['actual-a', 'actual-b'])
  for (const invalid of [[], [folders[0], folders[0]], [folders[0], { ...folders[1], access: 'read' }]]) {
    expect(() => workspaceReply(request(result('folders', { folders: invalid })))).toThrow()
  }
  expect(() => workspaceReply({ ...request(), tools: [] })).toThrow()
  expect(workspaceReply({ messages: [{ role: 'user', content: 'unrelated' }] })).toBeUndefined()
})

it('does not report completion for failed or missing tool results', () => {
  const first = result('folders', { folders })
  const roots = ['a', 'b'].map(rootId => ({ rootId, outcome: 'succeeded', content: [{ type: 'json', value: { state: 'applied', status: 'applied' } }] }))
  expect(workspaceReply(request(first, result('apply', { roots })))).toMatchObject({ phase: 'final' })
  expect(() => workspaceReply(request(first, result('apply', { roots: [roots[0], roots[0]] })))).toThrow()
  expect(() => workspaceReply(request(first, result('apply', { roots: [roots[0], { ...roots[1], content: [{ type: 'json', value: { state: 'applied', status: 'conflicted' } }] }] })))).toThrow()
  for (const roots of [[], [{ outcome: 'succeeded' }], [{ outcome: 'succeeded' }, { outcome: 'failed' }]]) {
    expect(() => workspaceReply(request(first, result('apply', { roots })))).toThrow()
  }
  expect(() => workspaceReply(request(first, result('wrong', {})))).toThrow()
})

it('requires exactly one chat and the ordered folder/apply/final requests', () => {
  const requests = [undefined, 'folders', 'apply', 'final'].map(workspacePhase => ({
    path: '/v1/chat/completions', model: 'desktop-proof-relaunch-model', authorized: true,
    imageInputCount: 0, imageMediaTypes: [], imageBytes: 0,
    ...(workspacePhase === undefined ? {} : { workspacePhase }),
  }))
  expect(() => assertRelaunchJourneyFixtureRequests(requests, 'relaunch-chat')).not.toThrow()
  for (let index = 0; index < requests.length; index++) {
    expect(() => assertRelaunchJourneyFixtureRequests(requests.filter((_, i) => i !== index), 'relaunch-chat')).toThrow()
    expect(() => assertRelaunchJourneyFixtureRequests(requests.map((value, i) => i === index ? { ...value, authorized: false } : value), 'relaunch-chat')).toThrow()
  }
  expect(() => assertRelaunchJourneyFixtureRequests([...requests].reverse(), 'relaunch-chat')).toThrow()
})
