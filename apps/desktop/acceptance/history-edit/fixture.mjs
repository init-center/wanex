import assert from 'node:assert/strict'
import { createServer } from 'node:http'

export const prompts = {
  plain: '只回答你好，不操作文件。',
  create: '在已授权文件夹创建 history-note.md，写入 original。',
  edit: '核对刚才已经写入的 history-note.md，保留文件，不要重复写入。',
  after: '解释当前状态，不要操作文件。',
}
export const fileText = 'original\n'

export async function historyFixture(credential) {
  const requests = [], failures = []
  const server = createServer(async (request, response) => {
    try {
      assert.equal(request.headers.authorization, `Bearer ${credential}`)
      if (request.method === 'GET' && request.url === '/v1/models') {
        response.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify({ data: [{ id: 'history-fixture-model', object: 'model' }] }))
        return
      }
      assert.equal(request.method, 'POST'); assert.equal(request.url, '/v1/chat/completions')
      const chunks = []; for await (const chunk of request) chunks.push(chunk)
      const body = JSON.parse(Buffer.concat(chunks).toString('utf8')); requests.push(body)
      const last = body.messages.findLastIndex(message => message.role === 'user')
      const text = body.messages[last].content
      const results = body.messages.slice(last + 1).filter(message => message.role === 'tool')
      const data = result => JSON.parse(result.content).find(part => part.type === 'json').value
      const call = (name, input) => {
        assert.ok(body.tools.some(tool => tool.function.name === name))
        return { tool_calls: [{ index: 0, id: `call_${results.length}`, type: 'function', function: { name, arguments: JSON.stringify(input) } }] }
      }
      let delta
      if (text === prompts.create) {
        if (results.length === 0) delta = call('workspace_list_folders', {})
        else if (results.length === 1) {
          const folder = data(results[0]).folders.find(folder => folder.access === 'read_write')
          assert.ok(folder)
          delta = call('workspace_apply_changeset', { changes: [{ grantId: folder.grantId, path: 'history-note.md', kind: 'create', targetText: fileText }] })
        } else {
          assert.ok(data(results[1]).roots.every(root => root.outcome === 'succeeded'))
          delta = { content: '文件已创建。' }
        }
      } else if (text === prompts.edit) {
        const context = body.messages.find(message => message.role === 'system' && typeof message.content === 'string' && message.content.startsWith('These are historical operation records'))
        assert.ok(context, 'actual model request must contain retained operation evidence')
        const retained = JSON.parse(context.content.slice(context.content.indexOf('\n') + 1))
        const change = retained.operations.flatMap(operation => operation.changes ?? []).find(change => change.files.some(file => file.target.path === 'history-note.md'))
        assert.equal(change?.status, 'applied')
        assert.equal(change.currentState, 'not_checked')
        assert.ok(!body.messages.some(message => message.role === 'user' && message.content === prompts.create))
        if (results.length === 0) delta = call('workspace_read_text', change.files[0].target)
        else { assert.equal(data(results[0]).text, fileText); delta = { content: '已核对，保留原文件，没有重复写入。' } }
      } else {
        assert.ok(text === prompts.plain || text === prompts.after, `unexpected prompt: ${text}`)
        delta = { content: text === prompts.plain ? '你好。' : '已有记录可供核对。' }
      }
      response.writeHead(200, { 'content-type': 'text/event-stream' })
      response.end(`data: ${JSON.stringify({ choices: [{ index: 0, delta, finish_reason: null }] })}\n\ndata: ${JSON.stringify({ choices: [{ index: 0, delta: {}, finish_reason: delta.tool_calls ? 'tool_calls' : 'stop' }] })}\n\ndata: [DONE]\n\n`)
    } catch (error) { failures.push(error.stack); response.writeHead(500).end('controlled fixture rejected incorrect request') }
  })
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve))
  return { requests, failures, url: `http://127.0.0.1:${server.address().port}/v1`, async close() {
    server.closeAllConnections(); await new Promise(resolve => server.close(resolve))
  } }
}
