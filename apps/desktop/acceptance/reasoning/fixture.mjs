import assert from 'node:assert/strict'
import { createServer } from 'node:http'

export async function reasoningFixture(credential) {
  const requests = [], failures = [], discoveries = []
  let release, held = new Promise(resolve => { release = resolve })
  const models = { a: { id: 'reasoning-a', supported_reasoning_efforts: ['low', 'high'] }, b: { id: 'reasoning-b', supported_reasoning_efforts: ['medium', 'high', 'max'] }, unknown: { id: 'reasoning-unknown' } }
  const server = createServer(async (request, response) => {
    try {
      assert.equal(request.headers.authorization, `Bearer ${credential}`)
      const match = /^\/(a|b|unknown)\/v1\/(models|chat\/completions)$/.exec(request.url)
      assert.ok(match)
      const name = match[1], model = models[name]
      if (request.method === 'GET') {
        assert.equal(match[2], 'models'); discoveries.push(name)
        response.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify({ data: [model] })); return
      }
      assert.equal(request.method, 'POST'); assert.equal(match[2], 'chat/completions')
      const chunks = []; for await (const chunk of request) chunks.push(chunk)
      const body = JSON.parse(Buffer.concat(chunks).toString('utf8')); requests.push(body)
      assert.equal(body.model, model.id)
      if (body.reasoning_effort !== undefined) assert.ok((name === "unknown" ? ["low", "high"] : model.supported_reasoning_efforts)?.includes(body.reasoning_effort))
      assert.ok(!('reasoningOptionId' in body) && !('thinking' in body))
      const lastUser = body.messages.findLastIndex(message => message.role === 'user')
      const prompt = body.messages[lastUser]?.content
      const toolDone = body.messages.slice(lastUser + 1).some(message => message.role === 'tool')
      let delta
      if (prompt === 'freeze' && !toolDone) {
        assert.ok(body.tools.some(tool => tool.function.name === 'workspace_list_folders'))
        await held
        delta = { tool_calls: [{ index: 0, id: 'call_reasoning_freeze', type: 'function', function: { name: 'workspace_list_folders', arguments: '{}' } }] }
      } else delta = { content: `verified:${prompt}:${body.model}:${body.reasoning_effort ?? 'default'}` }
      response.writeHead(200, { 'content-type': 'text/event-stream' })
      response.end(`data: ${JSON.stringify({ choices: [{ index: 0, delta, finish_reason: null }] })}\n\ndata: ${JSON.stringify({ choices: [{ index: 0, delta: {}, finish_reason: delta.tool_calls ? 'tool_calls' : 'stop' }] })}\n\ndata: [DONE]\n\n`)
    } catch (error) { failures.push(error.stack); if (!response.headersSent) response.writeHead(500); response.end('controlled provider rejected incorrect request') }
  })
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve))
  return { requests, failures, discoveries, url: name => `http://127.0.0.1:${server.address().port}/${name}/v1`, release: () => release(), async close() { release(); server.closeAllConnections(); await new Promise(resolve => server.close(resolve)) } }
}
