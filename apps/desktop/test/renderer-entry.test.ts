// @vitest-environment happy-dom
import type { ReactElement } from "react"
import { afterEach, expect, it, vi } from "vite-plus/test"

const mocks = vi.hoisted(() => ({
  render: vi.fn(),
  createHttpClient: vi.fn(() => ({})),
  installScrollReveal: vi.fn(() => () => {}),
}))
vi.mock("react-dom/client", () => ({ createRoot: () => ({ render: mocks.render }) }))
vi.mock("@wanex/assistant-ui/client", () => ({
  createHttpClient: mocks.createHttpClient,
  installScrollReveal: mocks.installScrollReveal,
}))
vi.mock("../src/renderer/product.js", () => ({ ProductRenderer: () => null }))

afterEach(() => {
  document.body.replaceChildren()
  document.documentElement.lang = ""
  performance.clearMarks()
  vi.clearAllMocks()
  vi.resetModules()
})

it.each(["/fixture/catalog", undefined])("passes the optional Host catalog path to the local client (%s)", async (path) => {
  document.body.innerHTML = '<div data-app-root></div><script data-app-client data-request-path="/fixture/request" data-provider-management-path="/fixture/providers" data-host-session-token="fixture-session"></script>'
  const script = document.querySelector<HTMLScriptElement>("script")!
  if (path !== undefined) script.dataset.modelCatalogRefreshPath = path
  await import("../src/renderer/entry.js")
  await vi.waitFor(() => expect(mocks.render).toHaveBeenCalledOnce())
  const element = mocks.render.mock.calls[0]![0] as ReactElement<{
    createLocalAssistantClient(): unknown
  }>
  element.props.createLocalAssistantClient()
  expect(mocks.createHttpClient).toHaveBeenCalledExactlyOnceWith({
    requestPath: "/fixture/request",
    providerManagementPath: "/fixture/providers",
    hostSessionToken: "fixture-session",
    ...(path === undefined ? {} : { modelCatalogRefreshPath: path }),
  })
  expect(script.dataset.providerModelDiscoveryPath).toBeUndefined()
})
