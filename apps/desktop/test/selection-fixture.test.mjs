import { afterEach, expect, it } from 'vite-plus/test'
import { listenSelectionFixture, selectableModelIds } from '../acceptance/selection/fixture.mjs'

let fixture
afterEach(async () => { await fixture?.close(); fixture = undefined })

it('serves only the explicit authenticated model list and records secret-free evidence', async () => {
  fixture = await listenSelectionFixture('fixture-secret')
  expect(() => fixture.assertAccepted()).toThrow('exactly one')
  const response = await fetch(`${fixture.baseUrl}/models`, { headers: { authorization: 'Bearer fixture-secret' } })
  expect(response.status).toBe(200)
  expect((await response.json()).data.map(model => model.id)).toEqual(selectableModelIds)
  expect(fixture.requests).toEqual([{ method: 'GET', path: '/v1/models', authorized: true }])
  expect(JSON.stringify(fixture.requests)).not.toContain('fixture-secret')
  fixture.assertAccepted()
  await fetch(`${fixture.baseUrl}/models`, { headers: { authorization: 'Bearer fixture-secret' } })
  expect(() => fixture.assertAccepted()).toThrow('exactly one')
})

it.each([
  ['GET', '/models', undefined],
  ['GET', '/models', 'Bearer wrong'],
  ['POST', '/chat/completions', 'Bearer fixture-secret'],
  ['POST', '/responses', 'Bearer fixture-secret'],
  ['POST', '/models', 'Bearer fixture-secret'],
  ['GET', '/models?extra=1', 'Bearer fixture-secret'],
])('rejects unexpected %s %s without inference', async (method, path, authorization) => {
  fixture = await listenSelectionFixture('fixture-secret')
  const response = await fetch(`${fixture.baseUrl}${path}`, { method,
    ...(authorization ? { headers: { authorization } } : {}),
  })
  expect(response.status).toBe(403)
  expect(() => fixture.assertAccepted()).toThrow('exactly one')
})
