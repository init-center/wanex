// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from "vite-plus/test"
import {
  markDesktopRendererBootstrap,
  markDesktopRendererRootCommit,
  observeDesktopInitialSnapshot,
  waitForDesktopInteractive,
} from "../src/renderer/startup.js"

const connectOnboarding = `<main data-ui-assistant-shell><section data-ui-settings-panel>
  <section data-ui-provider-settings aria-busy="false">
    <form data-ui-provider-form="connect"><input name="credential"><button type="submit">Connect</button></form>
  </section></section></main>`
const compatibleConnectOnboarding = `<main data-ui-assistant-shell><section data-ui-settings-panel>
  <section data-ui-provider-settings aria-busy="false">
    <form data-ui-provider-form="connect"><input name="baseUrl" type="url"><input name="credential"><button type="submit">Connect</button></form>
  </section></section></main>`
const modelsListSettings = `<main data-ui-assistant-shell><section data-ui-settings-panel>
  <section data-ui-provider-settings aria-busy="false">
    <button type="button" data-ui-action="add-provider">Connect provider</button>
    <div data-ui-provider-list></div>
  </section></section></main>`
const conversation = `<main data-ui-assistant-shell><form data-ui-composer>
  <textarea name="text"></textarea><button type="submit" disabled>Send</button></form>
  <button type="button" data-ui-model-selector data-ui-active-endpoint="model">Model</button></main>`
const firstRun = `<main data-ui-assistant-shell><div data-ui-provider-state="blocked"></div>
  <form data-ui-composer><textarea name="text"></textarea><button type="submit" disabled>Send</button>
  <button type="button" data-ui-action="open-settings">Connect model</button></form></main>`
const groupConversation = `<main data-ui-assistant-shell><div data-ui-provider-state="ready"></div>
  <section data-ui-team-main><form data-ui-team-composer><textarea name="team-message"></textarea>
  <button type="submit" disabled>Send to group</button></form></section></main>`

beforeEach(async () => {
  performance.clearMarks()
  markDesktopRendererBootstrap()
  markDesktopRendererRootCommit()
  await observeDesktopInitialSnapshot({
    async readInitialSnapshot() {
      return {} as never
    },
    async readSnapshot() {
      return {} as never
    },
    async dispatchAction() {
      return {} as never
    },
  }).readInitialSnapshot?.()
  vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockImplementation(() =>
    ({ width: 100, height: 30 }) as DOMRect)
})

afterEach(() => {
  document.body.innerHTML = ""
  vi.restoreAllMocks()
})

describe("Desktop first interactive boundary", () => {
  it.each([
    connectOnboarding,
    compatibleConnectOnboarding,
    modelsListSettings,
    conversation,
    firstRun,
    groupConversation,
  ])("waits for a usable surface and paint without submitting a form", async (html) => {
    document.body.innerHTML = html
    const submit = vi.fn()
    document.querySelector("form")?.addEventListener("submit", submit)
    const settled = vi.fn()
    const result = waitForDesktopInteractive()
    void result.then(settled)
    expect(settled).not.toHaveBeenCalled()
    await expect(result).resolves.toMatchObject({
      navigationToBootstrap: expect.any(Number),
      initialSnapshot: expect.any(Number),
      total: expect.any(Number),
    })
    expect(settled).toHaveBeenCalledOnce()
    expect(submit).not.toHaveBeenCalled()
  })

  it.each(["disabled", "hidden", "inert", "missing", "provider-blocked"])("rejects an unusable group %s route", async state => {
    document.body.innerHTML = groupConversation
    const input = document.querySelector<HTMLTextAreaElement>('textarea[name="team-message"]')!
    if (state === "disabled") input.disabled = true
    if (state === "hidden") input.hidden = true
    if (state === "inert") input.setAttribute("inert", "")
    if (state === "missing") input.remove()
    if (state === "provider-blocked") document.querySelector('[data-ui-provider-state]')!.setAttribute("data-ui-provider-state", "blocked")
    await expect(waitForDesktopInteractive(50)).rejects.toThrow("interactive onboarding form or composer")
  })

  it.each(["disabled", "hidden", "inert", "missing", "send-enabled"])("rejects an unusable first-run %s route", async state => {
    document.body.innerHTML = firstRun
    const setup = document.querySelector<HTMLButtonElement>('[data-ui-action="open-settings"]')!
    if (state === "disabled") setup.disabled = true
    if (state === "hidden") setup.hidden = true
    if (state === "inert") setup.setAttribute("inert", "")
    if (state === "missing") setup.remove()
    if (state === "send-enabled") document.querySelector<HTMLButtonElement>('button[type="submit"]')!.disabled = false
    await expect(waitForDesktopInteractive(50)).rejects.toThrow("interactive onboarding form or composer")
  })

  it("accepts an editable connect form even before submit becomes enabled", async () => {
    document.body.innerHTML = compatibleConnectOnboarding
    document.querySelector<HTMLButtonElement>('button[type="submit"]')!.disabled = true
    await expect(waitForDesktopInteractive()).resolves.toHaveProperty("total")
    expect(document.querySelector<HTMLButtonElement>('button[type="submit"]')!.disabled).toBe(true)
  })

  it("does not accept a provider settings section while aria-busy or saving", async () => {
    document.body.innerHTML = connectOnboarding
    document.querySelector("[data-ui-provider-settings]")!.setAttribute("aria-busy", "true")
    await expect(waitForDesktopInteractive(50)).rejects.toThrow("interactive onboarding form or composer")

    document.body.innerHTML = connectOnboarding
    document.querySelector("form")!.setAttribute("data-ui-provider-saving", "true")
    await expect(waitForDesktopInteractive(50)).rejects.toThrow("interactive onboarding form or composer")
  })

  it.each(["disabled", "hidden", "inert"])("rejects an unusable %s baseUrl field in openai-compatible connect form", async (state) => {
    document.body.innerHTML = compatibleConnectOnboarding
    const baseUrl = document.querySelector<HTMLInputElement>('input[name="baseUrl"]')!
    if (state === "disabled") baseUrl.disabled = true
    if (state === "hidden") baseUrl.hidden = true
    if (state === "inert") baseUrl.setAttribute("inert", "")
    await expect(waitForDesktopInteractive(50)).rejects.toThrow("interactive onboarding form or composer")
  })

  it("does not treat a hidden credential input as interactive", async () => {
    document.body.innerHTML = connectOnboarding.replace(
      '<input name="credential">',
      '<input type="hidden" name="credential" value="saved">',
    )
    await expect(waitForDesktopInteractive(50)).rejects.toThrow("interactive onboarding form or composer")
  })

  it("observes loading completion instead of treating a form skeleton as ready", async () => {
    document.body.innerHTML = connectOnboarding
    const loading = document.createElement("p")
    loading.setAttribute("data-ui-provider-loading", "")
    document.querySelector("[data-ui-settings-panel]")!.append(loading)
    const settled = vi.fn()
    const result = waitForDesktopInteractive().then(settled)
    expect(settled).not.toHaveBeenCalled()
    loading.remove()
    await result
    expect(settled).toHaveBeenCalledOnce()
  })

  it.each(["disabled", "hidden", "inert", "error", "missing"])("rejects a %s surface with a bounded failure", async (state) => {
    document.body.innerHTML = connectOnboarding
    const input = document.querySelector("input")!
    if (state === "disabled") input.disabled = true
    if (state === "hidden") input.hidden = true
    if (state === "inert") input.parentElement!.setAttribute("inert", "")
    if (state === "error") document.querySelector("[data-ui-settings-panel]")!.insertAdjacentHTML("beforeend", '<p role="alert">Failed</p>')
    if (state === "missing") input.remove()
    const result = expect(waitForDesktopInteractive(50)).rejects.toThrow("interactive onboarding form or composer")
    await result
  })

  it("reports bounded surface state when startup never becomes interactive", async () => {
    document.body.innerHTML = conversation
    document.querySelector("textarea")!.disabled = true
    await expect(waitForDesktopInteractive(50)).rejects.toThrow(
      "shell_present:loading_false:settings_absent:provider_form_absent:composer_present:textarea_disabled:model_enabled:provider_missing:error_absent",
    )
  })

  it("does not report loading when the Assistant shell is absent", async () => {
    await expect(waitForDesktopInteractive(50)).rejects.toThrow(
      "shell_missing:loading_false:settings_absent:provider_form_absent:composer_absent:textarea_missing:model_missing:provider_missing:error_absent",
    )
  })

  it("rechecks readiness after the paint boundary", async () => {
    document.body.innerHTML = conversation
    const settled = vi.fn()
    const result = waitForDesktopInteractive().then(settled)
    const textarea = document.querySelector("textarea")!
    textarea.disabled = true
    expect(settled).not.toHaveBeenCalled()
    textarea.disabled = false
    await result
    expect(settled).toHaveBeenCalledOnce()
  })

  it("delegates and times the exact initial snapshot request", async () => {
    performance.clearMarks()
    markDesktopRendererBootstrap()
    markDesktopRendererRootCommit()
    const snapshot = { value: "snapshot" } as never
    const readInitialSnapshot = vi.fn(async () => snapshot)
    const client = observeDesktopInitialSnapshot({
      readInitialSnapshot,
      async readSnapshot() {
        throw new Error("not used")
      },
      async dispatchAction() {
        throw new Error("not used")
      },
    })

    await expect(client.readInitialSnapshot?.()).resolves.toBe(snapshot)
    expect(readInitialSnapshot).toHaveBeenCalledOnce()
    const request = performance.getEntriesByName(
      "wanex.desktop.renderer.snapshot-request",
      "mark",
    ).at(-1)
    const response = performance.getEntriesByName(
      "wanex.desktop.renderer.snapshot-response",
      "mark",
    ).at(-1)
    expect(request).toBeDefined()
    expect(response).toBeDefined()
    expect(response!.startTime).toBeGreaterThanOrEqual(request!.startTime)
  })

  it("rejects incomplete startup evidence instead of fabricating a duration", async () => {
    performance.clearMarks()
    document.body.innerHTML = connectOnboarding
    await expect(waitForDesktopInteractive(50)).rejects.toThrow(
      "Desktop Renderer startup mark is missing",
    )
  })

  it("rejects Renderer startup marks that are out of order", async () => {
    performance.clearMarks()
    performance.mark("wanex.desktop.renderer.bootstrap", { startTime: 10 })
    performance.mark("wanex.desktop.renderer.root-commit", { startTime: 20 })
    performance.mark("wanex.desktop.renderer.snapshot-request", { startTime: 40 })
    performance.mark("wanex.desktop.renderer.snapshot-response", { startTime: 30 })
    performance.mark("wanex.desktop.renderer.assistant-surface", { startTime: 50 })
    document.body.innerHTML = connectOnboarding
    await expect(waitForDesktopInteractive()).rejects.toThrow(
      "Desktop Renderer startup marks are out of order",
    )
  })
})
