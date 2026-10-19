import { createServer } from 'node:http'

export const selectableModelIds = ['selection-fixture-model', 'selection-fixture-alternative']

export async function listenSelectionFixture(credential) {
  const requests = []
  const server = createServer((request, response) => {
    const evidence = { method: request.method, path: request.url,
      authorized: request.headers.authorization === `Bearer ${credential}` }
    requests.push(evidence)
    if (evidence.method !== 'GET' || evidence.path !== '/v1/models' || !evidence.authorized) {
      response.writeHead(403).end('Only authenticated read-only model discovery is allowed')
      return
    }
    response.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify({
      object: 'list', data: selectableModelIds.map(id => ({ id, object: 'model', owned_by: 'isolated-fixture' })),
    }))
  })
  await new Promise((resolve, reject) => {
    server.once('error', reject)
    server.listen(0, '127.0.0.1', resolve)
  })
  return {
    baseUrl: `http://127.0.0.1:${server.address().port}/v1`,
    requests,
    assertAccepted() {
      if (requests.length !== 1 || requests[0].method !== 'GET' ||
          requests[0].path !== '/v1/models' || !requests[0].authorized) {
        throw new Error(`Selection proof requires exactly one authenticated list request: ${JSON.stringify(requests)}`)
      }
    },
    async close() {
      const closed = new Promise((resolve, reject) => server.close(error => error ? reject(error) : resolve()))
      server.closeAllConnections()
      await closed
    },
  }
}
