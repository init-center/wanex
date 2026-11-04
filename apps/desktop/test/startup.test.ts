// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from "vite-plus/test"
import {
  markDesktopRendererBootstrap,
  markDesktopRendererRootCommit,
  observeDesktopInitialSnapshot,
  waitForDesktopInteractive,
} from "../src/renderer/startup.js"

const onboarding = `<main data-ui-assistant-shell><section data-ui-settings-panel>
  <form data-ui-provider-form data-ui-provider-saving="false"><input name="conversationModelId"><input name="credential">
  <button type="submit">Connect</button></form></section></main>`
const selectableOnboarding = onboarding.replace('<input name="conversationModelId">',
  '<div data-ui-model-picker="conversationModelId"><button type="button" data-ui-select="conversationModelId">Choose model</button><button type="button" data-ui-action="enter-model-id">Enter model ID</button></div>')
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
  it.each([onboarding, selectableOnboarding, conversation, firstRun, groupConversation])("waits for a usable surface and paint without submitting a form", async (html) => {
    document.body.innerHTML = html
    const submit = vi.fn()
    document.querySelector("form")!.addEventListener("submit", submit)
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

  it("accepts an empty catalog only when the explicit manual path is usable", async () => {
    document.body.innerHTML = selectableOnboarding
    document.querySelector<HTMLButtonElement>('[data-ui-select="conversationModelId"]')!.disabled = true
    const manual = document.querySelector<HTMLButtonElement>('[data-ui-action="enter-model-id"]')!
    const clicked = vi.fn()
    manual.addEventListener("click", clicked)
    await expect(waitForDesktopInteractive()).resolves.toHaveProperty("total")
    expect(clicked).not.toHaveBeenCalled()
    expect(document.querySelector('input[name="conversationModelId"]')).toBeNull()
  })

  it("accepts an editable picker before a model makes submit valid", async () => {
    document.body.innerHTML = selectableOnboarding
    document.querySelector<HTMLButtonElement>('button[type="submit"]')!.disabled = true
    await expect(waitForDesktopInteractive()).resolves.toHaveProperty("total")
    expect(document.querySelector<HTMLButtonElement>('button[type="submit"]')!.disabled).toBe(true)
  })

  it.each(["true", undefined])("does not accept a provider form with saving state %s", async (saving) => {
    document.body.innerHTML = selectableOnboarding
    const form = document.querySelector("form")!
    if (saving === undefined) form.removeAttribute("data-ui-provider-saving")
    else form.setAttribute("data-ui-provider-saving", saving)
    await expect(waitForDesktopInteractive(50)).rejects.toThrow("interactive onboarding form or composer")
  })

  it.each(["disabled", "hidden", "inert", "missing"])("rejects an unusable %s model picker", async (state) => {
    document.body.innerHTML = selectableOnboarding
    const picker = document.querySelector<HTMLElement>('[data-ui-model-picker]')!
    if (state === "disabled") for (const button of picker.querySelectorAll("button")) button.disabled = true
    if (state === "hidden") picker.hidden = true
    if (state === "inert") picker.setAttribute("inert", "")
    if (state === "missing") picker.remove()
    await expect(waitForDesktopInteractive(50)).rejects.toThrow("interactive onboarding form or composer")
  })

  it("does not treat a hidden Select form value as an interactive model field", async () => {
    document.body.innerHTML = onboarding.replace('<input name="conversationModelId">',
      '<input type="hidden" name="conversationModelId" value="saved-model">')
    await expect(waitForDesktopInteractive(50)).rejects.toThrow("interactive onboarding form or composer")
  })

  it("observes loading completion instead of treating a form skeleton as ready", async () => {
    document.body.innerHTML = onboarding
    const loading = document.createElement("p")
    loading.setAttribute("data-ui-provider-loading", "")
    document.querySelector("section")!.append(loading)
    const settled = vi.fn()
    const result = waitForDesktopInteractive().then(settled)
    expect(settled).not.toHaveBeenCalled()
    loading.remove()
    await result
    expect(settled).toHaveBeenCalledOnce()
  })

  it.each(["disabled", "hidden", "inert", "error", "missing"])('rejects a %s surface with a bounded failure', async (state) => {
    document.body.innerHTML = onboarding
    const input = document.querySelector("input")!
    if (state === "disabled") input.disabled = true
    if (state === "hidden") input.hidden = true
    if (state === "inert") input.parentElement!.setAttribute("inert", "")
    if (state === "error") document.querySelector("section")!.insertAdjacentHTML("beforeend", '<p role="alert">Failed</p>')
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
    document.body.innerHTML = onboarding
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
    document.body.innerHTML = onboarding
    await expect(waitForDesktopInteractive()).rejects.toThrow(
      "Desktop Renderer startup marks are out of order",
    )
  })
})
