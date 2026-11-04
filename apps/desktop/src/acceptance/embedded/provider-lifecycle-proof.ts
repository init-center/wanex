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
      await submitProviderForm({
        baseUrl: expected.primaryBaseUrl,
        modelId: expected.primaryModelId,
        active: true,
        credential: expected.credential
      })
      await waitFor(() =>
        document.querySelectorAll("[data-ui-provider]").length === 1 &&
        document.querySelector('[data-ui-provider-state="ready"]') !== null
      )

      await openProviderSettings()
      await submitProviderForm({
        baseUrl: expected.selectedBaseUrl,
        modelId: expected.selectedDraftModelId,
        active: false,
        credential: expected.credential
      })
      await waitFor(() =>
        document.querySelectorAll("[data-ui-provider]").length === 2
      )
      await openProviderSettings()
      const selectedProvider = await waitFor(() =>
        [...document.querySelectorAll("[data-ui-provider]")].find((provider) =>
          provider.getAttribute("data-ui-conversation-model-id") === expected.selectedDraftModelId
        )
      )
      await selectProvider(selectedProvider)
      const edit = await waitFor(() => {
        const candidate = document.querySelector(
          `[data-ui-provider-edit="${selectedProvider.getAttribute("data-ui-provider")}"]`
        )
        return candidate instanceof HTMLButtonElement && !candidate.disabled
          ? candidate
          : undefined
      })
      edit.click()
      const form = await waitFor(() => {
        const candidate = document.querySelector("[data-ui-provider-form]")
        const credential = candidate instanceof HTMLFormElement
          ? candidate.elements.namedItem("credential")
          : undefined
        return editableProviderForm(candidate) &&
          credential instanceof HTMLInputElement &&
          !credential.required &&
          credential.value === ""
          ? candidate
          : undefined
      })
      const credential = form.elements.namedItem("credential")
      if (!(credential instanceof HTMLInputElement)) {
        throw new Error("Provider edit did not make credential optional")
      }
      await enterConversationModelId(form, expected.selectedModelId)
      await submitProviderFormElement(form)
      await waitFor(() =>
        document.querySelector(
          `[data-ui-provider][data-ui-conversation-model-id="${expected.selectedModelId}"]`
        ) !== null
      )
      const edited = await waitFor(() => {
        const candidate = document.querySelector(
          `[data-ui-provider][data-ui-conversation-model-id="${expected.selectedModelId}"]`
        )
        const remove = document.querySelector(`[data-ui-provider-remove="${candidate?.getAttribute("data-ui-provider")}"]`)
        return candidate !== null &&
          document.querySelector("[data-ui-provider-form]") === null &&
          remove instanceof HTMLButtonElement &&
          !remove.disabled
          ? candidate
          : undefined
      })
      const selectedEndpointId =
        edited?.getAttribute("data-ui-conversation-endpoint-id") ?? ""
      if (selectedEndpointId.length === 0) {
        throw new Error("edited proof Provider connection ID is missing")
      }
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
      const selected = await waitFor(() => document.querySelector(
        `[data-ui-provider][data-ui-conversation-model-id="${expected.selectedModelId}"]`
      ) ?? undefined)
      await selectProvider(selected)
      const remove = await waitFor(() => {
        const candidate = document.querySelector(`[data-ui-provider-remove="${selected.getAttribute("data-ui-provider")}"]`)
        return candidate instanceof HTMLButtonElement && !candidate.disabled
          ? candidate
          : undefined
      })
      const connectionId = remove.getAttribute("data-ui-provider-remove") ?? ""
      remove.click()
      const confirmRemove = await waitFor(() => {
        const candidate = document.querySelector(
          `[data-ui-provider-remove-confirm="${connectionId}"]`
        )
        return candidate instanceof HTMLButtonElement && !candidate.disabled
          ? candidate
          : undefined
      })
      confirmRemove.click()
      await waitFor(() =>
        document.querySelector(
          `[data-ui-provider="${connectionId}"]`
        ) === null &&
        document.querySelectorAll("[data-ui-provider]").length === 1 &&
        document.querySelector('[data-ui-provider-state="ready"]') !== null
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

  async function submitProviderForm(request: {
    readonly baseUrl: string
    readonly modelId: string
    readonly active: boolean
    readonly credential: string
  }): Promise<void> {
    if (document.querySelector("[data-ui-provider-form]") === null) {
      const add = await waitFor(() => {
        const candidate = document.querySelector('[data-ui-action="add-provider"]')
        return candidate instanceof HTMLButtonElement && !candidate.disabled ? candidate : undefined
      })
      add.click()
    }
    const initialForm = await waitFor(() => {
      const candidate = document.querySelector("[data-ui-provider-form]")
      return editableProviderForm(candidate) ? candidate : undefined
    })
    const preset = initialForm.querySelector('[data-ui-select="presetId"]')
    if (!(preset instanceof HTMLButtonElement)) throw new Error("Provider preset control is missing")
    preset.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowDown", bubbles: true }))
    const option = await waitFor(() => {
      const candidate = document.querySelector('[role="option"][data-ui-select-option="openai-compatible"]')
      return candidate instanceof HTMLElement ? candidate : undefined
    })
    option.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true }))
    const form = await waitFor(() => {
      const current = document.querySelector("[data-ui-provider-form]")
      const currentPreset = current?.querySelector('[data-ui-select="presetId"]')
      return editableProviderForm(current) && current !== initialForm &&
        currentPreset instanceof HTMLButtonElement && !currentPreset.disabled &&
        currentPreset.getAttribute("aria-expanded") === "false" ? current : undefined
    })
    await setProviderField(form, "baseUrl", request.baseUrl)
    await enterConversationModelId(form, request.modelId)
    await setProviderField(form, "credential", request.credential)
    const active = form.elements.namedItem("makeConversationActive")
    if (active instanceof HTMLInputElement) active.checked = request.active
    await submitProviderFormElement(form)
    await waitFor(() => {
      const saved = [...document.querySelectorAll("[data-ui-provider]")].find(provider =>
        provider.getAttribute("data-ui-conversation-model-id") === request.modelId)
      return document.querySelector("[data-ui-provider-form]") === null && saved !== undefined &&
        document.querySelector(`[data-ui-provider-details="${saved.getAttribute("data-ui-provider")}"]`) !== null
    })
  }

  async function selectProvider(provider: Element): Promise<void> {
    const connectionId = provider.getAttribute("data-ui-provider")
    const select = await waitFor(() => {
      const candidate = document.querySelector(`[data-ui-provider-select="${connectionId}"]`)
      return candidate instanceof HTMLButtonElement && !candidate.disabled ? candidate : undefined
    })
    select.click()
    await waitFor(() => document.querySelector(`[data-ui-provider-details="${connectionId}"]`) !== null &&
      document.querySelector("[data-ui-provider-form]") === null)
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
    await waitFor(() => document.querySelector('[data-ui-provider-settings]') !== null)
  }

  async function enterConversationModelId(form: HTMLFormElement, value: string): Promise<void> {
    const manual = form.querySelector(
      '[data-ui-model-picker="conversationModelId"] [data-ui-action="enter-model-id"]'
    )
    if (!(manual instanceof HTMLButtonElement) || manual.disabled) {
      throw new Error("Provider proof manual model action is unavailable")
    }
    manual.click()
    await waitFor(() => {
      const input = form.querySelector('input[name="conversationModelId"]')
      return input instanceof HTMLInputElement && !input.disabled ? input : undefined
    })
    await setProviderField(form, "conversationModelId", value)
  }

  function editableProviderForm(candidate: Element | null): candidate is HTMLFormElement {
    if (!(candidate instanceof HTMLFormElement) || !candidate.isConnected ||
        candidate.getAttribute("data-ui-provider-saving") !== "false") return false
    const credential = candidate.querySelector('input[name="credential"]')
    const controls = candidate.querySelectorAll(
      '[data-ui-select="conversationModelId"], [data-ui-model-picker="conversationModelId"] [data-ui-action="enter-model-id"], input[name="conversationModelId"]'
    )
    return credential instanceof HTMLInputElement && !credential.disabled &&
      [...controls].some(control => control instanceof HTMLElement && !control.matches(':disabled, input[type="hidden"]'))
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
      return editableProviderForm(form) && button instanceof HTMLButtonElement && !button.disabled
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
