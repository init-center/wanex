// @vitest-environment happy-dom
import { afterEach, beforeEach, expect, it, vi } from "vite-plus/test"
import {
  wanexDesktopProviderLifecycleProofFactorySource,
  type WanexDesktopProviderLifecycleProofFactory,
} from "../src/acceptance/embedded/provider-lifecycle-proof.js"
import { wanexDesktopProviderRelaunchProofScript } from "../src/acceptance/embedded/provider-relaunch-proof-script.js"
import { runWanexDesktopProviderMediaRoutingProof } from "../src/acceptance/embedded/provider-media-routing-proof.js"
import type { WanexDesktopProviderJourneyProofContext } from "../src/acceptance/embedded/provider-multimodal-proof.js"
import {
  WANEX_DESKTOP_PROOF_RELAUNCH_MODEL_ID,
  WANEX_DESKTOP_PROOF_IMAGE_GENERATION_MODEL_ID,
  WANEX_DESKTOP_PROOF_IMAGE_UNDERSTANDING_MODEL_ID,
} from "../src/acceptance/embedded/proof-contract.js"

beforeEach(() => {
  vi.useFakeTimers()
  document.body.innerHTML = `<main data-ui-assistant-shell>
    <button data-ui-action="open-settings">Settings</button>
    <section data-ui-settings-panel><button data-ui-settings-nav="models">Models</button><div data-ui-provider-settings></div>
      <button type="button" data-ui-action="add-provider">Add provider</button>
      <p data-ui-provider-status></p><button data-ui-settings-nav="appearance">Appearance</button>
      <div data-ui-appearance-settings></div>
    </section></main>`
})
afterEach(() => {
  vi.clearAllTimers()
  vi.useRealTimers()
  document.body.replaceChildren()
})

function required<T extends HTMLElement>(selector: string): T {
  const value = document.querySelector(selector)
  if (!(value instanceof HTMLElement)) throw new Error(`Missing test element: ${selector}`)
  return value as T
}

function providerForm(onSubmit: (data: FormData) => void, manualClicks: string[], savedModel = "", allowSubmit = true): void {
  document.querySelector("[data-ui-provider-details]")?.remove()
  document.querySelector("[data-ui-provider-form]")?.remove()
  const form = document.createElement("form")
  form.setAttribute("data-ui-provider-form", "")
  form.setAttribute("data-ui-provider-saving", "false")
  form.innerHTML = `${savedModel ? "" : '<button type="button" data-ui-select="presetId" aria-expanded="false">Provider</button>'}
    <input name="baseUrl"><input type="password" name="credential" ${savedModel ? "" : "required"}>
    <button type="button" data-ui-action="enter-model-id">Unrelated model</button>
    <div data-ui-model-picker="conversationModelId">
      <button type="button" data-ui-select="conversationModelId">${savedModel || "Choose model"}</button>
      <button type="button" data-ui-action="enter-model-id">Enter model ID</button>
    </div>
    <input name="imageGenerationModelId"><input type="checkbox" name="imageGenerationAcceptsImages">
    <input type="checkbox" name="conversationInputImage"><input type="checkbox" name="conversationToolCalling">
    <input type="checkbox" name="makeConversationActive"><button type="submit" disabled>Save</button>`
  form.querySelector<HTMLButtonElement>('[data-ui-action="enter-model-id"]')!.addEventListener("click", () => {
    throw new Error("Proof clicked the wrong model picker")
  })
  const manual = form.querySelector<HTMLButtonElement>('[data-ui-model-picker] [data-ui-action="enter-model-id"]')!
  manual.addEventListener("click", () => {
    manualClicks.push(savedModel)
    // Model controls are committed asynchronously by the UI.
    setTimeout(() => {
      const picker = form.querySelector('[data-ui-model-picker]')!
      picker.innerHTML = '<input name="conversationModelId">'
      picker.querySelector<HTMLInputElement>("input")!.value = savedModel
      if (allowSubmit) setTimeout(() => {
        form.querySelector<HTMLButtonElement>('button[type="submit"]')!.disabled = false
      }, 75)
    }, 75)
  })
  const preset = form.querySelector<HTMLButtonElement>('[data-ui-select="presetId"]')
  preset?.addEventListener("keydown", event => {
    if (event.key !== "ArrowDown") return
    preset.setAttribute("aria-expanded", "true")
    const option = document.createElement("div")
    option.setAttribute("role", "option")
    option.setAttribute("data-ui-select-option", "openai-compatible")
    option.addEventListener("keydown", event => {
      if (event.key !== "Enter") return
      option.remove()
      // Leave the detached old trigger open: proof must observe the new form.
      providerForm(onSubmit, manualClicks, savedModel, allowSubmit)
    })
    document.body.append(option)
  })
  form.addEventListener("submit", event => {
    event.preventDefault()
    expect(form.querySelector<HTMLButtonElement>('button[type="submit"]')!.disabled).toBe(false)
    expect(form.getAttribute("data-ui-provider-saving")).toBe("false")
    const data = new FormData(form)
    form.setAttribute("data-ui-provider-saving", "true")
    for (const control of form.querySelectorAll<HTMLButtonElement | HTMLInputElement>("button, input")) control.disabled = true
    setTimeout(() => onSubmit(data), 75)
  })
  required("[data-ui-settings-panel]").append(form)
}

function providerDetails(row: HTMLElement, onEdit: () => void): void {
  document.querySelector('[data-ui-provider-form]')?.remove()
  document.querySelector('[data-ui-provider-details]')?.remove()
  const connectionId = row.getAttribute("data-ui-provider")!
  for (const select of document.querySelectorAll('[data-ui-provider-select]')) select.removeAttribute("aria-current")
  row.querySelector('[data-ui-provider-select]')!.setAttribute("aria-current", "true")
  required('[data-ui-settings-panel]').insertAdjacentHTML("beforeend", `<div data-ui-provider-details="${connectionId}">
    <header><button type="button" data-ui-provider-edit="${connectionId}">Edit</button>
      <button type="button" data-ui-provider-remove="${connectionId}">Remove</button></header></div>`)
  required<HTMLButtonElement>('[data-ui-provider-edit]').addEventListener("click", onEdit)
}

function providerRow(connectionId: string, modelId: string, onEdit: () => void): HTMLElement {
  const row = document.createElement("li")
  row.setAttribute("data-ui-provider", connectionId)
  row.setAttribute("data-ui-conversation-model-id", modelId)
  row.setAttribute("data-ui-conversation-endpoint-id", `endpoint-${connectionId}`)
  const select = document.createElement("button")
  select.type = "button"
  select.setAttribute("data-ui-provider-select", connectionId)
  select.textContent = modelId
  select.addEventListener("click", () => providerDetails(row, onEdit))
  row.append(select)
  required('[data-ui-provider-settings]').append(row)
  return row
}

it("serialized lifecycle proof explicitly opens manual entry for new and edited fixture IDs", async () => {
  const manualClicks: string[] = []
  const submissions: FormData[] = []
  function save(data: FormData): void {
    submissions.push(data)
    const model = String(data.get("conversationModelId"))
    let row: HTMLElement
    if (submissions.length < 3) {
      row = providerRow(model, model, () => providerForm(save, manualClicks,
        row.getAttribute("data-ui-conversation-model-id")!))
    } else {
      row = required('[data-ui-provider="draft"]')
      row.setAttribute("data-ui-conversation-model-id", model)
    }
    required("main").setAttribute("data-ui-provider-state", "ready")
    providerDetails(row, () => providerForm(save, manualClicks, model))
  }
  required('[data-ui-action="add-provider"]').addEventListener("click", () => providerForm(save, manualClicks))
  providerForm(save, manualClicks)
  const factory = new Function(`return (${wanexDesktopProviderLifecycleProofFactorySource()})`)() as WanexDesktopProviderLifecycleProofFactory
  const result = factory({ primaryBaseUrl: "http://localhost/primary", selectedBaseUrl: "http://localhost/selected",
    credential: "fixture-credential", primaryModelId: "primary", selectedDraftModelId: "draft", selectedModelId: "selected", fallbackResponse: "unused" }).configure()
  await vi.advanceTimersByTimeAsync(1000)
  await expect(result).resolves.toMatchObject({ providerConfigured: true, providerEditedWithoutCredential: true, configuredProviderCount: 2 })
  expect(manualClicks).toEqual(["", "", "draft"])
  expect(submissions.map(data => [data.get("conversationModelId"), data.get("credential")])).toEqual([
    ["primary", "fixture-credential"], ["draft", "fixture-credential"], ["selected", ""],
  ])
})

it.each(["lifecycle", "relaunch"] as const)("serialized %s proof never dispatches a provider submit while validation keeps it disabled", async (kind) => {
  const submitted = vi.fn()
  providerForm(submitted, [], "", false)
  const factory = new Function(`return (${wanexDesktopProviderLifecycleProofFactorySource()})`)() as WanexDesktopProviderLifecycleProofFactory
  const result = kind === "lifecycle"
    ? factory({ primaryBaseUrl: "http://localhost/primary", selectedBaseUrl: "http://localhost/selected",
      credential: "fixture-credential", primaryModelId: "primary", selectedDraftModelId: "draft", selectedModelId: "selected", fallbackResponse: "unused" }).configure()
    : new Function(`return ${wanexDesktopProviderRelaunchProofScript({
      step: "relaunch-configure", providerBaseUrl: "http://localhost", credential: "fixture-credential",
    })}`)() as Promise<unknown>
  const rejected = expect(result).rejects.toThrow(kind === "lifecycle"
    ? "Desktop proof condition timed out" : "Provider relaunch proof timed out during relaunch-configure")
  await vi.advanceTimersByTimeAsync(10_500)
  await rejected
  expect(submitted).not.toHaveBeenCalled()
})

it("serialized relaunch proof manually configures both fixtures while retaining the image field", async () => {
  const manualClicks: string[] = []
  const submissions: FormData[] = []
  function save(data: FormData): void {
    submissions.push(data)
    const row = providerRow(String(submissions.length), String(data.get("conversationModelId")), () => {
      throw new Error("Relaunch setup must add, not edit, the reader connection")
    })
    row.setAttribute("data-ui-image-generation-model-id", String(data.get("imageGenerationModelId")))
    required("main").setAttribute("data-ui-provider-state", "ready")
    required("[data-ui-provider-status]").textContent = "Provider saved"
    providerDetails(row, () => { throw new Error("Relaunch setup unexpectedly edited a saved provider") })
  }
  required('[data-ui-action="add-provider"]').addEventListener("click", () => providerForm(save, manualClicks))
  providerForm(save, manualClicks)
  const result = new Function(`return ${wanexDesktopProviderRelaunchProofScript({
    step: "relaunch-configure", providerBaseUrl: "http://localhost", credential: "fixture-credential",
  })}`)() as Promise<unknown>
  // Stop at the next journey owner; this fixture deliberately contains no Appearance controls.
  const stopped = expect(result).rejects.toThrow("Appearance controls are unavailable after Provider setup")
  await vi.advanceTimersByTimeAsync(1000)
  await stopped
  expect(manualClicks).toEqual(["", ""])
  expect(submissions.map(data => [data.get("conversationModelId"), data.get("credential")])).toEqual([
    [WANEX_DESKTOP_PROOF_RELAUNCH_MODEL_ID, "fixture-credential"],
    [WANEX_DESKTOP_PROOF_IMAGE_UNDERSTANDING_MODEL_ID, "fixture-credential"],
  ])
  expect(submissions[0]!.get("imageGenerationModelId")).toBe(WANEX_DESKTOP_PROOF_IMAGE_GENERATION_MODEL_ID)
  expect(submissions[0]!.get("imageGenerationAcceptsImages")).toBe("on")
  expect(submissions[0]!.get("conversationToolCalling")).toBe("on")
  expect(submissions[1]!.get("conversationInputImage")).toBe("on")
  expect(submissions[1]!.get("conversationToolCalling")).toBeNull()
})

it.each([true, false])("serialized media routing proof waits for the committed edit form and enabled submit (%s)", async allowSubmit => {
  const submitted = vi.fn()
  const oldForm = document.createElement("form")
  oldForm.setAttribute("data-ui-provider-form", "")
  required("main").append(oldForm)
  const session = document.createElement("button")
  session.setAttribute("data-ui-session-select", "previous-session")
  session.setAttribute("aria-current", "true")
  required("main").append(session)
  const primary = providerRow("primary", "primary", () => {
    const pendingForm = document.createElement("form")
    pendingForm.setAttribute("data-ui-provider-form", "")
    pendingForm.setAttribute("data-ui-provider-saving", "true")
    required('[data-ui-settings-panel]').append(pendingForm)
    setTimeout(() => {
      const form = document.createElement("form")
      form.setAttribute("data-ui-provider-form", "")
      form.setAttribute("data-ui-provider-saving", "false")
      form.innerHTML = '<input type="password" name="credential">' +
        '<div data-ui-model-picker="conversationModelId"><button type="button" data-ui-action="enter-model-id">Enter model ID</button></div>' +
        '<details data-ui-provider-advanced><summary>Capabilities</summary><input type="checkbox" name="conversationInputImage" checked></details>' +
        '<input type="checkbox" name="makeConversationActive"><button type="submit" disabled>Save</button>'
      form.addEventListener("change", () => {
        if (allowSubmit) setTimeout(() => { form.querySelector<HTMLButtonElement>('button[type="submit"]')!.disabled = false }, 75)
      })
      form.addEventListener("submit", event => {
        event.preventDefault()
        expect(form.isConnected).toBe(true)
        expect(form.querySelector<HTMLButtonElement>('button[type="submit"]')!.disabled).toBe(false)
        expect(form.querySelector<HTMLInputElement>('[name="conversationInputImage"]')!.checked).toBe(false)
        expect(form.querySelector<HTMLInputElement>('[name="makeConversationActive"]')!.checked).toBe(true)
        submitted()
        required("[data-ui-provider-status]").textContent = "Provider saved"
        providerDetails(primary, () => { throw new Error("Media routing proof unexpectedly reopened the saved edit") })
      })
      pendingForm.replaceWith(form)
    }, 75)
  })
  const vision = providerRow("vision", "vision", () => { throw new Error("Proof edited the wrong provider") })
  vision.setAttribute("data-ui-conversation-endpoint-id", "vision-endpoint")
  const context: WanexDesktopProviderJourneyProofContext = {
    startedAt: 0, configuredProviderCount: () => 2, providerReady: () => true, redacted: () => true,
    openProviderSettings: async () => {}, openAddMenuItem: vi.fn(), setControlValue: vi.fn(),
    result: vi.fn(), submitConversation: vi.fn(),
    waitFor: async (read, timeoutMs = 10_000, stage) => {
      if (stage === "image_understanding_setting") throw new Error("next journey owner")
      const deadline = Date.now() + timeoutMs
      while (Date.now() < deadline) {
        const value = read()
        if (value !== undefined && value !== false) return value
        await new Promise(resolve => setTimeout(resolve, 25))
      }
      throw new Error(`Timed out: ${stage}`)
    },
  }
  const run = new Function(`return (${runWanexDesktopProviderMediaRoutingProof.toString()})`)() as typeof runWanexDesktopProviderMediaRoutingProof
  const result = run({ modelId: "primary", visionModelId: "vision", imageUnderstandingText: "unused",
    imageUnderstandingDescription: "unused", imageUnderstandingResponse: "unused", imageEditText: "unused",
    imageEditPrompt: "unused", imageEditResponse: "unused", pngBase64: "unused", multimodalImageLabel: "unused" }, context)
  const stopped = expect(result).rejects.toThrow(allowSubmit ? "next journey owner" : "Timed out: media_provider_ready_to_save")
  await vi.advanceTimersByTimeAsync(10_500)
  await stopped
  expect(submitted).toHaveBeenCalledTimes(allowSubmit ? 1 : 0)
})
