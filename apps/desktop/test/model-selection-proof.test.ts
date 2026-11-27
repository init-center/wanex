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

interface RecordedAction {
  readonly kind: "connect" | "add" | "model" | "enable" | "purpose"
  readonly details: Readonly<Record<string, unknown>>
}

beforeEach(() => {
  vi.useFakeTimers()
  document.body.innerHTML = `<main data-ui-assistant-shell>
    <button data-ui-action="open-settings">Settings</button>
    <section data-ui-settings-panel>
      <button data-ui-settings-nav="models">Models</button>
      <button data-ui-settings-nav="appearance">Appearance</button>
      <section data-ui-provider-settings data-ui-provider-count="0" aria-busy="false">
        <button type="button" data-ui-action="add-provider">Connect provider</button>
        <button type="button" data-ui-select="model-purpose-default" data-placeholder="" aria-expanded="false">Not configured</button>
        <button type="button" data-ui-select="model-purpose-vision" data-placeholder="" aria-expanded="false">Not configured</button>
        <button type="button" data-ui-select="model-purpose-image-generation" data-placeholder="" aria-expanded="false">Not configured</button>
        <div data-ui-provider-list></div>
        <p data-ui-provider-status></p>
      </section>
      <div data-ui-appearance-settings></div>
    </section>
  </main>`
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

function mountLunarModelSettings(options: {
  readonly discoveredByUrl: Readonly<Record<string, string>>
  readonly allowSubmit?: boolean
  readonly actions: RecordedAction[]
}) {
  const allowSubmit = options.allowSubmit ?? true
  const section = required("[data-ui-provider-settings]")
  const list = required("[data-ui-provider-list]")
  const endpoints = new Map<string, { readonly modelId: string; readonly operation: "conversation" | "image.generate" }>()
  let nextConnectionIndex = 0

  function setBusy(busy: boolean) {
    section.setAttribute("aria-busy", String(busy))
  }

  function updateCount() {
    section.setAttribute("data-ui-provider-count", String(list.querySelectorAll("[data-ui-provider]").length))
  }

  function appendModelRow(
    connectionId: string,
    modelId: string,
    operation: "conversation" | "image.generate",
    enabled: boolean,
  ): HTMLElement {
    const endpointId = `endpoint_${connectionId}_${modelId}`
    endpoints.set(endpointId, { modelId, operation })
    const row = document.createElement("div")
    row.setAttribute("data-ui-provider-model", modelId)
    row.setAttribute("data-ui-endpoint-id", endpointId)
    row.innerHTML = `<button type="button">${modelId}</button>
      <input type="checkbox" role="switch" ${enabled ? "checked" : ""}>`
    const edit = row.querySelector<HTMLButtonElement>("button")!
    edit.addEventListener("click", () => openCapabilitiesForm(connectionId, modelId, operation))
    const toggle = row.querySelector<HTMLInputElement>('input[role="switch"]')!
    toggle.addEventListener("change", () => {
      options.actions.push({ kind: "enable", details: { connectionId, modelId, enabled: toggle.checked } })
      setBusy(true)
      setTimeout(() => {
        if (toggle.checked && operation === "conversation") {
          required("main").setAttribute("data-ui-provider-state", "ready")
        }
        setBusy(false)
      }, 25)
    })
    const details = required(`[data-ui-provider-details="${connectionId}"]`)
    details.insertBefore(row, details.querySelector("[data-ui-add-model]"))
    return row
  }

  function openConnectForm() {
    document.querySelector("[data-ui-provider-form]")?.remove()
    const form = document.createElement("form")
    form.setAttribute("data-ui-provider-form", "connect")
    form.innerHTML = `
      <button type="button" role="radio" data-ui-provider-preset="openai" aria-checked="true">OpenAI</button>
      <button type="button" role="radio" data-ui-provider-preset="openai-compatible" aria-checked="false">OpenAI-compatible</button>
      <div data-base-url-slot></div>
      <input type="password" name="credential" required>
      <button type="submit" ${allowSubmit ? "" : "disabled"}>Connect</button>`
    const compatible = form.querySelector<HTMLButtonElement>('[data-ui-provider-preset="openai-compatible"]')!
    compatible.addEventListener("click", () => {
      compatible.setAttribute("aria-checked", "true")
      form.querySelector('[data-ui-provider-preset="openai"]')!.setAttribute("aria-checked", "false")
      const slot = form.querySelector("[data-base-url-slot]")!
      slot.innerHTML = '<input name="baseUrl" type="url" required>'
      const baseUrlInput = slot.querySelector<HTMLInputElement>('input[name="baseUrl"]')!
      // Mirror Lunar's behavior: editing baseUrl clears credential.
      baseUrlInput.addEventListener("input", () => {
        form.querySelector<HTMLInputElement>('input[name="credential"]')!.value = ""
      })
    })
    form.addEventListener("submit", (event) => {
      event.preventDefault()
      expect(form.querySelector<HTMLButtonElement>('button[type="submit"]')!.disabled).toBe(false)
      const data = new FormData(form)
      const baseUrl = String(data.get("baseUrl") ?? "")
      const credential = String(data.get("credential") ?? "")
      options.actions.push({ kind: "connect", details: { baseUrl, credential } })
      setBusy(true)
      setTimeout(() => {
        form.remove()
        const connectionId = `conn_${++nextConnectionIndex}`
        const provider = document.createElement("div")
        provider.setAttribute("data-ui-provider", connectionId)
        provider.innerHTML = `
          <button type="button" data-ui-provider-select="${connectionId}">${baseUrl}</button>
          <div data-ui-provider-details="${connectionId}">
            <button type="button" data-ui-add-model="${connectionId}">Add model</button>
          </div>`
        provider.querySelector<HTMLButtonElement>(`[data-ui-provider-select="${connectionId}"]`)!.addEventListener("click", () => {
          const details = provider.querySelector(`[data-ui-provider-details="${connectionId}"]`)!
          if (details.hasAttribute("inert")) details.removeAttribute("inert")
          else details.setAttribute("inert", "")
        })
        provider.querySelector<HTMLButtonElement>(`[data-ui-add-model="${connectionId}"]`)!.addEventListener("click", () => {
          openAddModelForm(connectionId)
        })
        list.append(provider)
        updateCount()
        const discovered = options.discoveredByUrl[baseUrl]
        if (discovered) {
          appendModelRow(connectionId, discovered, "conversation", false)
        }
        required("[data-ui-provider-status]").textContent = "Provider saved"
        setBusy(false)
      }, 25)
    })
    required("[data-ui-settings-panel]").append(form)
  }

  function openAddModelForm(connectionId: string) {
    document.querySelector("[data-ui-provider-form]")?.remove()
    let operation: "conversation" | "image.generate" = "conversation"
    const form = document.createElement("form")
    form.setAttribute("data-ui-provider-form", "add")
    form.innerHTML = `
      <input name="modelId" required>
      <button type="button" data-ui-select="modelOperation" aria-expanded="false">Conversation</button>
      <button type="submit">Save</button>`
    const opTrigger = form.querySelector<HTMLButtonElement>('[data-ui-select="modelOperation"]')!
    opTrigger.addEventListener("click", () => {
      opTrigger.setAttribute("aria-expanded", "true")
      const option = document.createElement("div")
      option.setAttribute("data-ui-select-option", "image.generate")
      option.textContent = "Image generation"
      option.addEventListener("click", () => {
        operation = "image.generate"
        opTrigger.setAttribute("aria-expanded", "false")
        opTrigger.textContent = "Image generation"
        option.remove()
      })
      required("[data-ui-settings-panel]").append(option)
    })
    form.addEventListener("submit", (event) => {
      event.preventDefault()
      expect(form.querySelector('input[name="credential"]')).toBeNull()
      const modelId = String(new FormData(form).get("modelId") ?? "")
      options.actions.push({ kind: "add", details: { connectionId, modelId, operation } })
      setBusy(true)
      setTimeout(() => {
        form.remove()
        appendModelRow(connectionId, modelId, operation, true)
        required("[data-ui-provider-status]").textContent = "Provider saved"
        setBusy(false)
      }, 25)
    })
    required("[data-ui-settings-panel]").append(form)
  }

  function openCapabilitiesForm(
    connectionId: string,
    modelId: string,
    operation: "conversation" | "image.generate",
  ) {
    document.querySelector("[data-ui-provider-form]")?.remove()
    const form = document.createElement("form")
    form.setAttribute("data-ui-provider-form", "model")
    form.innerHTML = `
      <input name="displayName" value="${modelId}">
      <input type="checkbox" role="switch" name="vision">
      ${operation === "conversation" ? '<input type="checkbox" role="switch" name="toolCalling">' : ""}
      <button type="submit" disabled>Save changes</button>`
    form.addEventListener("change", () => {
      if (allowSubmit) {
        form.querySelector<HTMLButtonElement>('button[type="submit"]')!.disabled = false
      }
    })
    form.addEventListener("submit", (event) => {
      event.preventDefault()
      const data = new FormData(form)
      options.actions.push({
        kind: "model",
        details: {
          connectionId,
          modelId,
          vision: data.has("vision"),
          ...(operation === "conversation" ? { toolCalling: data.has("toolCalling") } : {}),
        },
      })
      setBusy(true)
      setTimeout(() => {
        form.remove()
        required("[data-ui-provider-status]").textContent = "Provider saved"
        setBusy(false)
      }, 25)
    })
    required("[data-ui-settings-panel]").append(form)
  }

  for (const purpose of ["default", "vision", "image-generation"] as const) {
    const trigger = required<HTMLButtonElement>(`[data-ui-select="model-purpose-${purpose}"]`)
    trigger.addEventListener("click", () => {
      trigger.setAttribute("aria-expanded", "true")
      const popup = document.createElement("div")
      for (const [endpointId, meta] of endpoints) {
        const option = document.createElement("div")
        option.setAttribute("data-ui-select-option", endpointId)
        option.textContent = meta.modelId
        option.addEventListener("click", () => {
          popup.remove()
          trigger.setAttribute("aria-expanded", "false")
          trigger.removeAttribute("data-placeholder")
          trigger.textContent = meta.modelId
          options.actions.push({ kind: "purpose", details: { purpose, endpointId } })
        })
        popup.append(option)
      }
      required("[data-ui-settings-panel]").append(popup)
    })
  }

  required('[data-ui-action="add-provider"]').addEventListener("click", openConnectForm)
  return { openConnectForm, appendModelRow, setBusy, updateCount }
}

it("serialized lifecycle proof connects two providers, enables primary, and adds selected model without credential", async () => {
  const actions: RecordedAction[] = []
  mountLunarModelSettings({
    discoveredByUrl: {
      "http://localhost/primary": "primary",
      "http://localhost/selected": "draft",
    },
    actions,
  })
  const factory = new Function(`return (${wanexDesktopProviderLifecycleProofFactorySource()})`)() as WanexDesktopProviderLifecycleProofFactory
  const result = factory({
    primaryBaseUrl: "http://localhost/primary",
    selectedBaseUrl: "http://localhost/selected",
    credential: "fixture-credential",
    primaryModelId: "primary",
    selectedDraftModelId: "draft",
    selectedModelId: "selected",
    fallbackResponse: "unused",
  }).configure()
  await vi.advanceTimersByTimeAsync(1_500)
  await expect(result).resolves.toMatchObject({
    providerConfigured: true,
    providerEditedWithoutCredential: true,
    configuredProviderCount: 2,
    selectedEndpointId: "endpoint_conn_2_selected",
  })
  expect(actions).toEqual([
    { kind: "connect", details: { baseUrl: "http://localhost/primary", credential: "fixture-credential" } },
    { kind: "enable", details: { connectionId: "conn_1", modelId: "primary", enabled: true } },
    { kind: "connect", details: { baseUrl: "http://localhost/selected", credential: "fixture-credential" } },
    { kind: "add", details: { connectionId: "conn_2", modelId: "selected", operation: "conversation" } },
  ])
})

it.each(["lifecycle", "relaunch"] as const)("serialized %s proof never dispatches a provider submit while validation keeps it disabled", async (kind) => {
  const actions: RecordedAction[] = []
  mountLunarModelSettings({
    discoveredByUrl: {},
    allowSubmit: false,
    actions,
  })
  const factory = new Function(`return (${wanexDesktopProviderLifecycleProofFactorySource()})`)() as WanexDesktopProviderLifecycleProofFactory
  const result = kind === "lifecycle"
    ? factory({
      primaryBaseUrl: "http://localhost/primary",
      selectedBaseUrl: "http://localhost/selected",
      credential: "fixture-credential",
      primaryModelId: "primary",
      selectedDraftModelId: "draft",
      selectedModelId: "selected",
      fallbackResponse: "unused",
    }).configure()
    : new Function(`return ${wanexDesktopProviderRelaunchProofScript({
      step: "relaunch-configure",
      providerBaseUrl: "http://localhost",
      credential: "fixture-credential",
    })}`)() as Promise<unknown>
  const rejected = expect(result).rejects.toThrow(
    kind === "lifecycle"
      ? "Desktop proof condition timed out"
      : "Provider relaunch proof timed out during relaunch-configure",
  )
  await vi.advanceTimersByTimeAsync(10_500)
  await rejected
  expect(actions).toEqual([])
})

it("serialized relaunch proof configures primary, image generation + purpose, and vision reader via Lunar dialogs", async () => {
  const actions: RecordedAction[] = []
  mountLunarModelSettings({
    discoveredByUrl: {
      "http://localhost/relaunch": WANEX_DESKTOP_PROOF_RELAUNCH_MODEL_ID,
      "http://localhost/vision": WANEX_DESKTOP_PROOF_IMAGE_UNDERSTANDING_MODEL_ID,
    },
    actions,
  })
  const result = new Function(`return ${wanexDesktopProviderRelaunchProofScript({
    step: "relaunch-configure",
    providerBaseUrl: "http://localhost",
    credential: "fixture-credential",
  })}`)() as Promise<unknown>
  // Stop at the next journey owner; this fixture deliberately contains no Appearance controls.
  const stopped = expect(result).rejects.toThrow("Appearance controls are unavailable after Provider setup")
  await vi.advanceTimersByTimeAsync(2_000)
  await stopped
  expect(actions).toEqual([
    { kind: "connect", details: { baseUrl: "http://localhost/relaunch", credential: "fixture-credential" } },
    { kind: "enable", details: { connectionId: "conn_1", modelId: WANEX_DESKTOP_PROOF_RELAUNCH_MODEL_ID, enabled: true } },
    { kind: "model", details: { connectionId: "conn_1", modelId: WANEX_DESKTOP_PROOF_RELAUNCH_MODEL_ID, vision: true, toolCalling: true } },
    { kind: "add", details: { connectionId: "conn_1", modelId: WANEX_DESKTOP_PROOF_IMAGE_GENERATION_MODEL_ID, operation: "image.generate" } },
    { kind: "model", details: { connectionId: "conn_1", modelId: WANEX_DESKTOP_PROOF_IMAGE_GENERATION_MODEL_ID, vision: true } },
    { kind: "purpose", details: { purpose: "image-generation", endpointId: `endpoint_conn_1_${WANEX_DESKTOP_PROOF_IMAGE_GENERATION_MODEL_ID}` } },
    { kind: "connect", details: { baseUrl: "http://localhost/vision", credential: "fixture-credential" } },
    { kind: "enable", details: { connectionId: "conn_2", modelId: WANEX_DESKTOP_PROOF_IMAGE_UNDERSTANDING_MODEL_ID, enabled: true } },
    { kind: "model", details: { connectionId: "conn_2", modelId: WANEX_DESKTOP_PROOF_IMAGE_UNDERSTANDING_MODEL_ID, vision: true, toolCalling: false } },
  ])
})

it.each([true, false])("serialized media routing proof waits for the committed model form and enabled submit (%s)", async (allowSubmit) => {
  const submitted = vi.fn()
  const session = document.createElement("button")
  session.setAttribute("data-ui-session-select", "previous-session")
  session.setAttribute("aria-current", "true")
  required("main").append(session)

  const list = required("[data-ui-provider-list]")
  list.innerHTML = `
    <div data-ui-provider="primary">
      <button type="button" data-ui-provider-select="primary">Primary</button>
      <div data-ui-provider-details="primary" inert>
        <div data-ui-provider-model="primary" data-ui-endpoint-id="primary-endpoint">
          <button type="button">primary</button>
        </div>
      </div>
    </div>
    <div data-ui-provider="vision">
      <button type="button" data-ui-provider-select="vision">Vision</button>
      <div data-ui-provider-details="vision" inert>
        <div data-ui-provider-model="vision" data-ui-endpoint-id="vision-endpoint">
          <button type="button">vision</button>
        </div>
      </div>
    </div>`
  for (const select of list.querySelectorAll<HTMLButtonElement>("[data-ui-provider-select]")) {
    select.addEventListener("click", () => {
      const id = select.getAttribute("data-ui-provider-select")!
      list.querySelector(`[data-ui-provider-details="${id}"]`)!.removeAttribute("inert")
    })
  }
  required<HTMLButtonElement>('[data-ui-provider-model="primary"] button').addEventListener("click", () => {
    setTimeout(() => {
      const form = document.createElement("form")
      form.setAttribute("data-ui-provider-form", "model")
      form.innerHTML = `
        <input name="displayName" value="primary">
        <input type="checkbox" role="switch" name="vision" checked>
        <button type="submit" disabled>Save</button>`
      form.addEventListener("change", () => {
        if (allowSubmit) {
          setTimeout(() => {
            form.querySelector<HTMLButtonElement>('button[type="submit"]')!.disabled = false
          }, 75)
        }
      })
      form.addEventListener("submit", (event) => {
        event.preventDefault()
        expect(form.isConnected).toBe(true)
        expect(form.querySelector<HTMLButtonElement>('button[type="submit"]')!.disabled).toBe(false)
        expect(form.querySelector<HTMLInputElement>('[name="vision"]')!.checked).toBe(false)
        submitted()
        form.remove()
      })
      required("[data-ui-settings-panel]").append(form)
    }, 75)
  })
  required<HTMLButtonElement>('[data-ui-provider-model="vision"] button').addEventListener("click", () => {
    throw new Error("Proof edited the wrong provider")
  })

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
        await new Promise((resolve) => setTimeout(resolve, 25))
      }
      throw new Error(`Timed out: ${stage}`)
    },
  }
  const run = new Function(`return (${runWanexDesktopProviderMediaRoutingProof.toString()})`)() as typeof runWanexDesktopProviderMediaRoutingProof
  const result = run({
    modelId: "primary",
    visionModelId: "vision",
    imageUnderstandingText: "unused",
    imageUnderstandingDescription: "unused",
    imageUnderstandingResponse: "unused",
    imageEditText: "unused",
    imageEditPrompt: "unused",
    imageEditResponse: "unused",
    pngBase64: "unused",
    multimodalImageLabel: "unused",
  }, context)
  const stopped = expect(result).rejects.toThrow(allowSubmit ? "next journey owner" : "Timed out: media_provider_ready_to_save")
  await vi.advanceTimersByTimeAsync(10_500)
  await stopped
  expect(submitted).toHaveBeenCalledTimes(allowSubmit ? 1 : 0)
})
