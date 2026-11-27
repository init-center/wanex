export interface WanexDesktopProviderLifecycleProofExpected {
  readonly primaryBaseUrl: string
  readonly selectedBaseUrl: string
  readonly credential: string
  readonly primaryModelId: string
  readonly selectedDraftModelId: string
  readonly selectedModelId: string
  readonly fallbackResponse: string
}

export interface WanexDesktopProviderLifecycleConfiguredResult {
  readonly providerConfigured: true
  readonly providerEditedWithoutCredential: true
  readonly configuredProviderCount: 2
  readonly selectedEndpointId: string
}

export interface WanexDesktopProviderLifecycleRemovalResult {
  readonly activeProviderRemoved: true
  readonly fallbackProviderReady: true
  readonly fallbackModelId: string
  readonly fallbackModelResponseVisible: true
}

export interface WanexDesktopProviderLifecycleProof {
  configure(): Promise<WanexDesktopProviderLifecycleConfiguredResult>
  removeSelectedAndRunFallback(
    reportProgress: (
      progress: Partial<WanexDesktopProviderLifecycleRemovalResult>
    ) => void
  ): Promise<WanexDesktopProviderLifecycleRemovalResult>
}

export type WanexDesktopProviderLifecycleProofFactory = (
  expected: WanexDesktopProviderLifecycleProofExpected
) => WanexDesktopProviderLifecycleProof

export function wanexDesktopProviderLifecycleProofFactorySource(): string {
  return createWanexDesktopProviderLifecycleProof.toString()
}

function createWanexDesktopProviderLifecycleProof(
  expected: WanexDesktopProviderLifecycleProofExpected
): WanexDesktopProviderLifecycleProof {
  return {
    async configure() {
      await openProviderSettings()
      const primary = await connectProvider({
        baseUrl: expected.primaryBaseUrl,
        credential: expected.credential,
        discoveredModelId: expected.primaryModelId,
        expectedProviderCount: 1
      })
      await enableModel(primary.connectionId, expected.primaryModelId)
      await waitFor(() =>
        document.querySelectorAll("[data-ui-provider]").length === 1 &&
        document.querySelector('[data-ui-provider-state="ready"]') !== null &&
        !providerSettingsBusy()
      )

      await openProviderSettings()
      const selected = await connectProvider({
        baseUrl: expected.selectedBaseUrl,
        credential: expected.credential,
        discoveredModelId: expected.selectedDraftModelId,
        expectedProviderCount: 2
      })
      const selectedEndpointId = await addModelWithoutCredential(
        selected.connectionId,
        expected.selectedModelId
      )
      await waitFor(() =>
        document.querySelectorAll("[data-ui-provider]").length === 2 &&
        document.querySelector("[data-ui-provider-form]") === null &&
        document.querySelector('[data-ui-provider-state="ready"]') !== null &&
        !providerSettingsBusy()
      )
      return {
        providerConfigured: true,
        providerEditedWithoutCredential: true,
        configuredProviderCount: 2,
        selectedEndpointId
      }
    },
    async removeSelectedAndRunFallback(reportProgress) {
      const previous = await waitFor(() => settledComposer())
      const sessionId = previous.timeline.getAttribute("data-ui-session-id")
      const operationId = previous.timeline.getAttribute("data-ui-operation-id")
      await openProviderSettings()
      const selected = await findModelLocation(expected.selectedModelId)
      const primary = await findModelLocation(expected.primaryModelId)
      const menuTrigger = await waitFor(() => {
        const candidate = document.querySelector(
          `[data-ui-provider-menu="${selected.connectionId}"]`
        )
        return candidate instanceof HTMLButtonElement &&
          candidate.getAttribute("aria-disabled") !== "true" &&
          !candidate.disabled
          ? candidate
          : undefined
      })
      menuTrigger.click()
      const removeAction = await waitFor(() => {
        const candidate = document.querySelector(
          `[data-ui-provider-remove="${selected.connectionId}"]`
        )
        return candidate instanceof HTMLButtonElement && !candidate.disabled
          ? candidate
          : undefined
      })
      removeAction.click()
      const confirmRemove = await waitFor(() => {
        const candidate = document.querySelector(
          '[data-ui-settings-confirm-action="provider-remove"]'
        )
        return candidate instanceof HTMLButtonElement && !candidate.disabled
          ? candidate
          : undefined
      })
      confirmRemove.click()
      // Removing the active provider must not silently fail over to another model.
      await waitFor(() =>
        document.querySelector(
          `[data-ui-provider="${selected.connectionId}"]`
        ) === null &&
        document.querySelectorAll("[data-ui-provider]").length === 1 &&
        document.querySelector('[data-ui-provider-state="blocked"]') !== null &&
        !providerSettingsBusy()
      )
      await selectModelPurpose("default", primary.endpointId)
      await waitFor(() =>
        document.querySelector('[data-ui-provider-state="ready"]') !== null &&
        !providerSettingsBusy()
      )
      const closeSettings = document.querySelector(
        '[data-ui-settings-panel] [data-ui-action="close-settings"]'
      )
      if (!(closeSettings instanceof HTMLButtonElement)) {
        throw new Error("Provider settings close control is missing")
      }
      closeSettings.click()
      await waitFor(() => document.querySelector("[data-ui-settings-panel]") === null)
      const ready = await waitFor(() => {
        const current = settledComposer()
        return current?.timeline.getAttribute("data-ui-session-id") === sessionId &&
          current.timeline.getAttribute("data-ui-operation-id") === operationId
          ? current
          : undefined
      })
      const surface = ready.surface
      const modelSelect = surface?.querySelector(
        'button[data-ui-model-selector]'
      )
      const fallbackModelId =
        modelSelect instanceof HTMLButtonElement
          ? modelSelect.textContent?.split(" \u00b7 ")[0]?.trim() ?? ""
          : ""
      if (fallbackModelId !== expected.primaryModelId) {
        throw new Error(`Provider fallback selected unexpected model: ${fallbackModelId}`)
      }
      reportProgress({
        activeProviderRemoved: true,
        fallbackProviderReady: true,
        fallbackModelId
      })
      const beforeUsers = rowIds(surface, "user")
      const beforeAssistants = rowIds(surface, "assistant")
      setControlValue(ready.textarea, "")
      const cleared = await waitFor(() => {
        const current = settledComposer()
        return current !== undefined && current.textarea.value === "" &&
          current.button.disabled ? current : undefined
      })
      const source = "Verify the surviving Provider"
      setControlValue(cleared.textarea, source)
      const draft = await waitFor(() => {
        const current = settledComposer()
        return current !== undefined && current.textarea.value === source &&
          !current.button.disabled &&
          current.timeline.getAttribute("data-ui-session-id") === sessionId &&
          current.timeline.getAttribute("data-ui-operation-id") === operationId
          ? current : undefined
      })
      const submit = new Event("submit", { bubbles: true, cancelable: true })
      draft.form.dispatchEvent(submit)
      if (!submit.defaultPrevented) {
        throw new Error("fallback conversation was not submitted")
      }
      await waitFor(() => {
        const current = settledComposer()
        if (current === undefined ||
          current.timeline.getAttribute("data-ui-session-id") !== sessionId ||
          current.timeline.getAttribute("data-ui-operation-id") === operationId) {
          return false
        }
        const users = newRows(current.surface, beforeUsers, "user")
        const assistants = newRows(current.surface, beforeAssistants, "assistant")
        return users.length === 1 && assistants.length === 1 &&
          users[0]?.textContent?.includes(source) === true &&
          assistants[0]?.textContent?.includes(expected.fallbackResponse) === true
      })
      reportProgress({ fallbackModelResponseVisible: true })
      return {
        activeProviderRemoved: true,
        fallbackProviderReady: true,
        fallbackModelId,
        fallbackModelResponseVisible: true
      }
    }
  }

  function settledComposer() {
    const surface = document.querySelector('[data-ui-assistant-shell]')
    const timeline = surface?.querySelector(
      '[data-ui-conversation-timeline][data-ui-conversation-state="succeeded"]'
    )
    const form = surface?.querySelector(
      '[data-ui-composer][data-ui-composer-mode="submit"]'
    )
    const textarea = form?.querySelector('textarea[name="text"]')
    const button = form?.querySelector('button[type="submit"]')
    return surface instanceof HTMLElement && timeline instanceof HTMLElement &&
      Boolean(timeline.getAttribute("data-ui-session-id")) &&
      Boolean(timeline.getAttribute("data-ui-operation-id")) &&
      surface.querySelector("[data-ui-transient-assistant]") === null &&
      form instanceof HTMLFormElement && form.isConnected &&
      textarea instanceof HTMLTextAreaElement && textarea.isConnected &&
      !textarea.disabled && button instanceof HTMLButtonElement && button.isConnected
      ? { surface, timeline, form, textarea, button } : undefined
  }

  function rowIds(surface: Element, role: "user" | "assistant"): Set<string> {
    return new Set([...surface.querySelectorAll(
      `[data-ui-conversation-row][data-ui-role="${role}"]`
    )].map((row) => row.getAttribute("data-ui-conversation-row") ?? ""))
  }

  function newRows(surface: Element, before: Set<string>, role: "user" | "assistant") {
    return [...surface.querySelectorAll(
      `[data-ui-conversation-row][data-ui-role="${role}"]`
    )].filter((row) => {
      const id = row.getAttribute("data-ui-conversation-row")
      return id !== null && id.length > 0 && !before.has(id)
    })
  }

  function providerSettingsBusy(): boolean {
    return document.querySelector("[data-ui-provider-settings]")
      ?.getAttribute("aria-busy") === "true"
  }

  async function connectProvider(request: {
    readonly baseUrl: string
    readonly credential: string
    readonly discoveredModelId: string
    readonly expectedProviderCount: number
  }): Promise<{ readonly connectionId: string }> {
    const existingIds = new Set(
      [...document.querySelectorAll("[data-ui-provider]")]
        .map((node) => node.getAttribute("data-ui-provider") ?? "")
    )
    if (document.querySelector('[data-ui-provider-form="connect"]') === null) {
      const add = await waitFor(() => {
        const candidate = document.querySelector('[data-ui-action="add-provider"]')
        return candidate instanceof HTMLButtonElement && !candidate.disabled
          ? candidate
          : undefined
      })
      add.click()
    }
    const form = await waitFor(() => {
      const candidate = document.querySelector('[data-ui-provider-form="connect"]')
      return candidate instanceof HTMLFormElement && candidate.isConnected
        ? candidate
        : undefined
    })
    const preset = await waitFor(() => {
      const candidate = form.querySelector('[data-ui-provider-preset="openai-compatible"]')
      return candidate instanceof HTMLButtonElement && !candidate.disabled
        ? candidate
        : undefined
    })
    if (preset.getAttribute("aria-checked") !== "true") {
      preset.click()
    }
    await waitFor(() => {
      const baseUrl = form.querySelector('input[name="baseUrl"]')
      return preset.getAttribute("aria-checked") === "true" &&
        baseUrl instanceof HTMLInputElement && !baseUrl.disabled
        ? baseUrl
        : undefined
    })
    // Changing baseUrl clears credential in Lunar's connect form, so set baseUrl first.
    await setProviderField(form, "baseUrl", request.baseUrl)
    await setProviderField(form, "credential", request.credential)
    await submitProviderFormElement(form)
    const connectionId = await waitFor(() => {
      if (document.querySelector("[data-ui-provider-form]") !== null) return undefined
      if (document.querySelectorAll("[data-ui-provider]").length !== request.expectedProviderCount) {
        return undefined
      }
      if (providerSettingsBusy()) return undefined
      const added = [...document.querySelectorAll("[data-ui-provider]")].find((node) => {
        const id = node.getAttribute("data-ui-provider")
        return id !== null && id.length > 0 && !existingIds.has(id)
      })
      const id = added?.getAttribute("data-ui-provider")
      if (!id) return undefined
      const details = document.querySelector(`[data-ui-provider-details="${id}"]`)
      const modelRow = details?.querySelector(`[data-ui-provider-model="${request.discoveredModelId}"]`)
      return details instanceof HTMLElement &&
        !details.hasAttribute("inert") &&
        modelRow instanceof HTMLElement
        ? id
        : undefined
    })
    return { connectionId }
  }

  async function enableModel(connectionId: string, modelId: string): Promise<string> {
    await expandProvider(connectionId)
    const row = await waitFor(() => {
      const details = document.querySelector(`[data-ui-provider-details="${connectionId}"]`)
      const candidate = details?.querySelector(`[data-ui-provider-model="${modelId}"]`)
      return details instanceof HTMLElement &&
        !details.hasAttribute("inert") &&
        candidate instanceof HTMLElement
        ? candidate
        : undefined
    })
    const toggle = row.querySelector('input[type="checkbox"][role="switch"]')
    if (!(toggle instanceof HTMLInputElement) || toggle.disabled) {
      throw new Error(`Provider model switch is unavailable: ${modelId}`)
    }
    if (!toggle.checked) {
      toggle.click()
    }
    return await waitFor(() => {
      if (providerSettingsBusy()) return undefined
      const currentRow = document.querySelector(
        `[data-ui-provider-details="${connectionId}"] [data-ui-provider-model="${modelId}"]`
      )
      const currentToggle = currentRow?.querySelector('input[type="checkbox"][role="switch"]')
      const endpointId = currentRow?.getAttribute("data-ui-endpoint-id") ?? ""
      return currentToggle instanceof HTMLInputElement &&
        currentToggle.checked &&
        endpointId.length > 0
        ? endpointId
        : undefined
    })
  }

  async function addModelWithoutCredential(
    connectionId: string,
    modelId: string
  ): Promise<string> {
    await expandProvider(connectionId)
    const addModel = await waitFor(() => {
      const candidate = document.querySelector(`[data-ui-add-model="${connectionId}"]`)
      return candidate instanceof HTMLButtonElement && !candidate.disabled
        ? candidate
        : undefined
    })
    addModel.click()
    const form = await waitFor(() => {
      const candidate = document.querySelector('[data-ui-provider-form="add"]')
      const input = candidate?.querySelector('input[name="modelId"]')
      return candidate instanceof HTMLFormElement &&
        input instanceof HTMLInputElement && !input.disabled
        ? candidate
        : undefined
    })
    if (form.querySelector('input[name="credential"]') !== null) {
      throw new Error("Add-model flow unexpectedly requested a credential")
    }
    await setProviderField(form, "modelId", modelId)
    await submitProviderFormElement(form)
    return await waitFor(() => {
      if (document.querySelector("[data-ui-provider-form]") !== null || providerSettingsBusy()) {
        return undefined
      }
      const row = document.querySelector(
        `[data-ui-provider-details="${connectionId}"] [data-ui-provider-model="${modelId}"]`
      )
      const toggle = row?.querySelector('input[type="checkbox"][role="switch"]')
      const endpointId = row?.getAttribute("data-ui-endpoint-id") ?? ""
      return row instanceof HTMLElement &&
        toggle instanceof HTMLInputElement &&
        toggle.checked &&
        endpointId.length > 0
        ? endpointId
        : undefined
    })
  }

  async function expandProvider(connectionId: string): Promise<void> {
    const details = document.querySelector(`[data-ui-provider-details="${connectionId}"]`)
    if (details instanceof HTMLElement && !details.hasAttribute("inert")) return
    const trigger = await waitFor(() => {
      const candidate = document.querySelector(`[data-ui-provider-select="${connectionId}"]`)
      return candidate instanceof HTMLButtonElement && !candidate.disabled
        ? candidate
        : undefined
    })
    trigger.click()
    await waitFor(() => {
      const current = document.querySelector(`[data-ui-provider-details="${connectionId}"]`)
      return current instanceof HTMLElement && !current.hasAttribute("inert")
        ? true
        : undefined
    })
  }

  async function findModelLocation(modelId: string): Promise<{
    readonly connectionId: string
    readonly endpointId: string
  }> {
    const providers = [...document.querySelectorAll("[data-ui-provider]")]
    for (const provider of providers) {
      const connectionId = provider.getAttribute("data-ui-provider")
      if (!connectionId) continue
      await expandProvider(connectionId)
      const row = document.querySelector(
        `[data-ui-provider-details="${connectionId}"] [data-ui-provider-model="${modelId}"]`
      )
      const endpointId = row?.getAttribute("data-ui-endpoint-id") ?? ""
      if (row instanceof HTMLElement && endpointId.length > 0) {
        return { connectionId, endpointId }
      }
    }
    throw new Error(`Configured proof model is missing: ${modelId}`)
  }

  async function selectModelPurpose(purpose: string, endpointId: string): Promise<void> {
    const trigger = await waitFor(() => {
      const candidate = document.querySelector(`[data-ui-select="model-purpose-${purpose}"]`)
      return candidate instanceof HTMLButtonElement && !candidate.disabled
        ? candidate
        : undefined
    })
    trigger.click()
    const option = await waitFor(() =>
      [...document.querySelectorAll(`[data-ui-select-option="${endpointId}"]`)].find(
        (candidate) =>
          candidate instanceof HTMLElement &&
          candidate.closest("[hidden], [inert]") === null
      ) as HTMLElement | undefined
    )
    option.click()
    await waitFor(() =>
      !providerSettingsBusy() &&
      trigger.getAttribute("aria-expanded") !== "true" &&
      (endpointId === ""
        ? trigger.hasAttribute("data-placeholder")
        : !trigger.hasAttribute("data-placeholder"))
    )
  }

  async function openProviderSettings(): Promise<void> {
    if (document.querySelector("[data-ui-settings-panel]") === null) {
      const trigger = await waitFor(() => {
        const candidate = document.querySelector(
          '[data-ui-action="open-settings"]'
        )
        return candidate instanceof HTMLButtonElement ? candidate : undefined
      })
      trigger.click()
      await waitFor(() =>
        document.querySelector("[data-ui-settings-panel]") !== null
      )
    }
    const models = await waitFor(() => {
      const candidate = document.querySelector('[data-ui-settings-nav="models"]')
      return candidate instanceof HTMLButtonElement && !candidate.disabled ? candidate : undefined
    })
    models.click()
    await waitFor(() =>
      document.querySelector("[data-ui-provider-settings]") !== null &&
      document.querySelector("[data-ui-provider-loading]") === null &&
      !providerSettingsBusy()
    )
  }

  async function setProviderField(
    form: HTMLFormElement,
    name: string,
    value: string
  ): Promise<void> {
    const field = form.elements.namedItem(name)
    if (!(field instanceof HTMLInputElement) && !(field instanceof HTMLSelectElement)) {
      throw new Error(`Provider proof field is missing: ${name}`)
    }
    setControlValue(field, value)
    // Yield to React's event commit before observing the field or submitting.
    await new Promise(resolve => setTimeout(resolve, 0))
    await waitFor(() => {
      const current = form.elements.namedItem(name)
      return (current instanceof HTMLInputElement || current instanceof HTMLSelectElement) &&
        current.isConnected && current.value === value
    })
  }

  function setControlValue(
    control: HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement,
    value: string,
  ): void {
    const prototype = control instanceof HTMLTextAreaElement
      ? HTMLTextAreaElement.prototype
      : control instanceof HTMLSelectElement
        ? HTMLSelectElement.prototype
        : HTMLInputElement.prototype
    const setter = Object.getOwnPropertyDescriptor(prototype, "value")?.set
    setter?.call(control, value)
    control.dispatchEvent(new Event("input", { bubbles: true }))
    control.dispatchEvent(new Event("change", { bubbles: true }))
  }

  async function submitProviderFormElement(form: HTMLFormElement): Promise<void> {
    await waitFor(() => {
      const button = form.querySelector('button[type="submit"]')
      return form.isConnected &&
        !providerSettingsBusy() &&
        button instanceof HTMLButtonElement && !button.disabled
    })
    const event = new Event("submit", { bubbles: true, cancelable: true })
    form.dispatchEvent(event)
    if (!event.defaultPrevented) {
      throw new Error("Provider proof form was not submitted")
    }
  }

  async function waitFor<T>(
    read: () => T | false | undefined,
    timeoutMs = 10_000
  ): Promise<T> {
    const end = Date.now() + timeoutMs
    while (Date.now() < end) {
      const value = read()
      if (value !== undefined && value !== false) return value
      await new Promise((resolve) => setTimeout(resolve, 50))
    }
    throw new Error("Desktop proof condition timed out")
  }
}
