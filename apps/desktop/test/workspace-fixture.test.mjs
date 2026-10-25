import { expect, it } from 'vite-plus/test'
import { workspacePrompt, workspaceReply, defaultWorkspacePrompt, workspaceLongLine } from '../scripts/workspace-fixture.mjs'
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
  const changes = JSON.parse(reply.delta.tool_calls[0].function.arguments).changes
  expect(changes.every(change => change.baseText === undefined && /^[a-f0-9]{64}$/.test(change.baseSha256))).toBe(true)
  expect(changes[0]).toMatchObject({ targetText: 'after-0\n' })
  expect(changes[1]).toMatchObject({ edits: [{ oldText: 'before', newText: 'after-1' }] })
  expect(changes[1]).not.toHaveProperty('targetText')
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
  const final = workspaceReply(request(first, result('apply', { roots })))
  expect(final.delta.content).toContain(`\`\`\`text\n${workspaceLongLine}\n\`\`\``)
  expect(final.delta.content).toContain(`    Indented output: ${workspaceLongLine}`)
  expect(() => workspaceReply(request(first, result('apply', { roots: [roots[0], roots[0]] })))).toThrow()
  expect(() => workspaceReply(request(first, result('apply', { roots: [roots[0], { ...roots[1], content: [{ type: 'json', value: { state: 'applied', status: 'conflicted' } }] }] })))).toThrow()
  for (const roots of [[], [{ outcome: 'succeeded' }], [{ outcome: 'succeeded' }, { outcome: 'failed' }]]) {
    expect(() => workspaceReply(request(first, result('apply', { roots })))).toThrow()
  }
  expect(() => workspaceReply(request(first, result('wrong', {})))).toThrow()
})

it('requires exactly one chat and the ordered default-directory/folder/apply/final requests', () => {
  const requests = [undefined, 'default-list', 'default-final', 'folders', 'apply', 'final'].map(workspacePhase => ({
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

it('demonstrates a pre-bound default directory through a real listing, never a preparation tool or synthetic success', () => {
  const body = { messages: [{ role: 'system', content: JSON.stringify({ workspace: { defaultWorkspace: { kind: 'session_owned' } } }) }, { role: 'user', content: defaultWorkspacePrompt }], tools: [{ function: { name: 'workspace_list_directory' } }] }
  expect(workspaceReply(body)).toMatchObject({ phase: 'default-list' })
  expect(workspaceReply({ ...body, messages: [...body.messages, result('default-list', { entries: [], truncated: false })] })).toMatchObject({ phase: 'default-final' })
  expect(() => workspaceReply({ ...body, messages: body.messages.slice(1) })).toThrow()
  expect(() => workspaceReply({ ...body, tools: [...body.tools, { function: { name: 'workspace_prepare_task_directory' } }] })).toThrow()
  expect(() => workspaceReply({ ...body, messages: [...body.messages, result('default-list', { entries: [{ name: 'unexpected' }], truncated: false })] })).toThrow()
})
