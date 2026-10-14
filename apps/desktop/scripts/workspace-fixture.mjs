export const workspacePrompt = 'Update note.txt in both added folders for the installed workspace check.'
export const workspaceResponse = 'Updated both authorized folders.'
export const workspaceFolderNames = ['project-a', 'project-b']

// Only model output is simulated. Grants and mutation results must come from tools.
export function workspaceReply(body) {
  const messages = body.messages ?? []
  const userIndex = messages.findLastIndex(message => message.role === 'user')
  const user = messages[userIndex]
  const text = typeof user?.content === 'string' ? user.content
    : user?.content?.filter(part => part.type === 'text').map(part => part.text).join('\n')
  if (text !== workspacePrompt) return undefined
  const results = messages.slice(userIndex + 1).filter(message => message.role === 'tool')
  const call = (phase, name, input) => {
    if (!body.tools?.some(tool => tool.function?.name === name)) throw new Error(`Workspace fixture requires ${name}`)
    return { phase, delta: { tool_calls: [{ index: 0, id: `desktop-workspace-${phase}`,
      type: 'function', function: { name, arguments: JSON.stringify(input) } }] }, finish: 'tool_calls' }
  }
  if (results.length === 0) return call('folders', 'workspace_list_folders', {})
  if (results[0].tool_call_id !== 'desktop-workspace-folders') throw new Error('Unexpected workspace folder result')
  const folders = jsonResult(results[0]).folders
  if (!Array.isArray(folders) || folders.length !== 2 ||
      new Set(folders.map(folder => folder.grantId)).size !== 2) throw new Error('Expected two distinct authorized folders')
  const ordered = workspaceFolderNames.map(name => {
    const folder = folders.find(folder => folder.name === name)
    if (!folder || folder.access !== 'read_write' || typeof folder.grantId !== 'string') throw new Error('Missing writable folder grant')
    return folder
  })
  if (results.length === 1) return call('apply', 'workspace_apply_changeset', {
    title: 'Update authorized notes',
    changes: ordered.map((folder, index) => ({ grantId: folder.grantId, path: 'note.txt',
      kind: 'update', baseText: 'before\n', targetText: `after-${index}\n` })),
  })
  if (results.length !== 2 || results[1].tool_call_id !== 'desktop-workspace-apply') throw new Error('Unexpected workspace apply result')
  const applied = jsonResult(results[1]).roots
  if (!Array.isArray(applied) || applied.length !== 2 ||
      new Set(applied.map(root => root.rootId)).size !== 2 ||
      applied.some(root => root.outcome !== 'succeeded' ||
        !root.content?.some(part => part.type === 'json' && part.value.state === 'applied' && part.value.status === 'applied'))) {
    throw new Error('Workspace mutations did not succeed')
  }
  return { phase: 'final', delta: { content: workspaceResponse }, finish: 'stop' }
}

function jsonResult(message) {
  const parts = JSON.parse(message.content)
  if (!Array.isArray(parts) || parts.length !== 1 || parts[0].type !== 'json') {
    throw new Error('Expected canonical JSON tool content')
  }
  return parts[0].value
}
