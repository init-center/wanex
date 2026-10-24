import { createHash } from 'node:crypto'

export const workspacePrompt = 'Update note.txt in both added folders for the installed workspace check.'
export const workspaceResponse = 'Updated both authorized folders.'
export const workspaceLongLine = 'captured_workspace_output_'.repeat(80)
export const workspaceFolderNames = ['project-a', 'project-b']
export const defaultWorkspacePrompt = "List this conversation's working directory without changing files."
export const defaultWorkspaceResponse = 'The conversation working directory is empty; no files were changed.'

// Only model output is simulated. Grants and mutation results must come from tools.
export function workspaceReply(body) {
  const messages = body.messages ?? []
  const userIndex = messages.findLastIndex(message => message.role === 'user')
  const user = messages[userIndex]
  const text = typeof user?.content === 'string' ? user.content
    : user?.content?.filter(part => part.type === 'text').map(part => part.text).join('\n')
  if (text !== workspacePrompt && text !== defaultWorkspacePrompt) return undefined
  const results = messages.slice(userIndex + 1).filter(message => message.role === 'tool')
  const call = (phase, name, input) => {
    if (!body.tools?.some(tool => tool.function?.name === name)) throw new Error(`Workspace fixture requires ${name}`)
    return { phase, delta: { tool_calls: [{ index: 0, id: `desktop-workspace-${phase}`,
      type: 'function', function: { name, arguments: JSON.stringify(input) } }] }, finish: 'tool_calls' }
  }
  if (text === defaultWorkspacePrompt) {
    const environment = JSON.stringify(messages.filter(message => message.role === 'system'))
    if (!environment.includes('session_owned') || body.tools?.some(tool => tool.function?.name === 'workspace_prepare_task_directory')) throw new Error('Default workspace must be prepared before model execution')
    if (results.length === 0) return call('default-list', 'workspace_list_directory', { path: '.' })
    if (results.length !== 1 || results[0].tool_call_id !== 'desktop-workspace-default-list') throw new Error('Unexpected default directory tool result')
    const listing = jsonResult(results[0])
    if (!Array.isArray(listing.entries) || listing.entries.length !== 0 || listing.truncated !== false) throw new Error('Expected a real empty default workspace')
    return { phase: 'default-final', delta: { content: defaultWorkspaceResponse }, finish: 'stop' }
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
    // Exercise both hash-only replacement and local snippets through the
    // installed Host/native path, preserving the existing result assertions.
    changes: ordered.map((folder, index) => ({ grantId: folder.grantId, path: 'note.txt',
      kind: 'update', baseSha256: createHash('sha256').update('before\n').digest('hex'),
      ...(index === 0 ? { targetText: `after-${index}\n` }
        : { edits: [{ oldText: 'before', newText: `after-${index}` }] }) })),
  })
  if (results.length !== 2 || results[1].tool_call_id !== 'desktop-workspace-apply') throw new Error('Unexpected workspace apply result')
  const applied = jsonResult(results[1]).roots
  if (!Array.isArray(applied) || applied.length !== 2 ||
      new Set(applied.map(root => root.rootId)).size !== 2 ||
      applied.some(root => root.outcome !== 'succeeded' ||
        !root.content?.some(part => part.type === 'json' && part.value.state === 'applied' && part.value.status === 'applied'))) {
    throw new Error('Workspace mutations did not succeed')
  }
  return { phase: 'final', delta: { content: `${workspaceResponse}\n\n\`\`\`text\n${workspaceLongLine}\n\`\`\`\n\n    Indented output: ${workspaceLongLine}\n\nThe file changes above are complete.` }, finish: 'stop' }
}

function jsonResult(message) {
  const parts = JSON.parse(message.content)
  if (!Array.isArray(parts) || parts.length !== 1 || parts[0].type !== 'json') {
    throw new Error('Expected canonical JSON tool content')
  }
  return parts[0].value
}
