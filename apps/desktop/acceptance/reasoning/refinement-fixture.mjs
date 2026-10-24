import assert from 'node:assert/strict'
import { createServer } from 'node:http'

export async function refinementFixture(credential) {
  const requests = [], discoveries = [], failures = []
  let mode = 'id-only', release
  const held = new Promise(resolve => { release = resolve })
  const server = createServer(async (request, response) => {
    try {
      assert.equal(request.headers.authorization, `Bearer ${credential}`)
      if (request.method === 'GET' && request.url === '/v1/models') {
        discoveries.push(mode)
        if (mode === 'failure') { response.writeHead(503).end('controlled unavailable'); return }
        const declared = mode === 'id-only' ? {} : { supported_reasoning_efforts: mode === 'low-high' ? ['low', 'high'] : mode === 'low-only' ? ['low'] : [] }
        response.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify({ data: [{ id: 'reasoning-template-alias', ...declared }] })); return
      }
      assert.equal(request.method, 'POST'); assert.equal(request.url, '/v1/chat/completions')
      const chunks = []; for await (const chunk of request) chunks.push(chunk)
      const body = JSON.parse(Buffer.concat(chunks).toString('utf8')); requests.push(body)
      assert.equal(body.model, 'reasoning-template-alias')
      const userIndex = body.messages.findLastIndex(message => message.role === 'user'), prompt = body.messages[userIndex].content
      const toolDone = body.messages.slice(userIndex + 1).some(message => message.role === 'tool')
      let delta
      if (prompt === 'freeze' && !toolDone) {
        assert.equal(body.reasoning_effort, 'high'); assert.ok(body.tools.some(tool => tool.function.name === 'workspace_list_folders'))
        await held
        delta = { tool_calls: [{ index: 0, id: 'reasoning_refinement_call', type: 'function', function: { name: 'workspace_list_folders', arguments: '{}' } }] }
      } else delta = { content: `verified:${prompt}:${body.reasoning_effort ?? 'default'}` }
      response.writeHead(200, { 'content-type': 'text/event-stream' }).end(`data: ${JSON.stringify({ choices: [{ index: 0, delta, finish_reason: null }] })}\n\ndata: ${JSON.stringify({ choices: [{ index: 0, delta: {}, finish_reason: delta.tool_calls ? 'tool_calls' : 'stop' }] })}\n\ndata: [DONE]\n\n`)
    } catch (error) { failures.push(error.stack); if (!response.headersSent) response.writeHead(500); response.end('incorrect controlled request') }
  })
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve))
  return { requests, discoveries, failures, url: `http://127.0.0.1:${server.address().port}/v1`, mode(value) { mode = value }, release: () => release(), async close() { release(); server.closeAllConnections(); await new Promise(resolve => server.close(resolve)) } }
}
