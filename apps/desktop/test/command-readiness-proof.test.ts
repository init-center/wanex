// @vitest-environment happy-dom

import { afterEach, describe, expect, it, vi } from "vite-plus/test";
import { runWanexDesktopRendererProof } from "../src/acceptance/embedded/proof.js";
import type { WanexDesktopRendererLayoutProofFactory } from "../src/acceptance/embedded/renderer-layout-proof.js";

afterEach(async () => {
  await vi.runAllTimersAsync();
  vi.useRealTimers();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  document.body.replaceChildren();
});

describe("installed Lunar command palette acceptance", () => {
  it("verifies empty Add menu, global search palette conversation/shortcuts, and clean dismissal", async () => {
    const fixture = startProof();
    await vi.advanceTimersByTimeAsync(250);
    expect(await fixture.result).toMatchObject({
      ok: true,
      sessionNavigationTruth: true,
      commandPaletteContextual: true,
      commandPaletteListsConversation: true,
      commandPaletteListsShortcuts: true,
      builtinDiagnosticCommandsHidden: true,
    });
    expect(fixture.closures).toBe(1);
  });

  it("fails when hidden builtin diagnostic command leaks into the palette", async () => {
    const fixture = startProof({ leakBuiltinStatus: true });
    await vi.advanceTimersByTimeAsync(250);
    expect(await fixture.result).toMatchObject({
      ok: false,
      commandPaletteContextual: true,
      builtinDiagnosticCommandsHidden: false,
    });
  });

  it("fails at command_close when the palette close control never becomes enabled", async () => {
    const fixture = startProof({ closeDisabled: true });
    await vi.advanceTimersByTimeAsync(20_100);
    expect(await fixture.result).toMatchObject({
      ok: false,
      failureStage: "command_close",
    });
    expect(fixture.closures).toBe(0);
  });
});

// Controlled DOM deliberately isolates the real acceptance driver from React,
// Provider and layout timing; the installed journey separately proves integration.
function startProof(options: {
  readonly leakBuiltinStatus?: boolean;
  readonly closeDisabled?: boolean;
} = {}) {
  vi.useFakeTimers();
  vi.stubGlobal("fetch", vi.fn(async () => ({ status: 404 })));
  document.body.innerHTML = `
    <main data-ui-assistant-shell>
      <section data-ui-settings-panel><button data-ui-action="close-settings">Close</button></section>
      <span data-ui-provider-state="ready"></span>
      <nav data-ui-session-drawer aria-label="Conversation navigation">
        <button type="button" data-ui-session-search>Search</button>
        <div data-ui-session-list></div>
      </nav>
      <section data-ui-conversation-main aria-label="Conversation">
        <span data-ui-selected-session-title></span>
        <div data-ui-composer-dock><form data-ui-composer data-ui-composer-mode="submit">
          <textarea name="text" aria-label="Message"></textarea>
          <button type="submit" aria-label="Send message">Send</button>
          <button type="button" data-ui-model-selector></button>
          <button type="button" data-ui-action="open-add-menu">Add</button>
          <input data-ui-attachment-input type="file">
        </form></div>
      </section>
    </main>`;
  let closures = 0;
  required('[data-ui-action="close-settings"]').addEventListener("click", () => {
    required('[data-ui-settings-panel]').remove();
  });
  const model = required<HTMLButtonElement>('[data-ui-model-selector]');
  model.addEventListener("click", () => {
    const item = document.createElement("button");
    item.dataset.uiEndpoint = "selected";
    item.addEventListener("click", () => {
      model.dataset.uiActiveEndpoint = "selected";
      item.remove();
    });
    document.body.append(item);
  });
  required('textarea').addEventListener("keydown", (event) => {
    if ((event as KeyboardEvent).key !== "Enter") return;
    event.preventDefault();
    required('[data-ui-selected-session-title]').textContent = expected.heading;
    required('[data-ui-session-list]').innerHTML = `
      <button data-ui-session-select="session" aria-current="true">
        <span data-ui-session-title>${expected.heading}</span>
        <time data-ui-session-when>Just now</time>
      </button>`;
    const timeline = document.createElement("div");
    timeline.setAttribute("role", "log");
    timeline.setAttribute("aria-label", "Conversation messages");
    timeline.dataset.uiConversationTimeline = "";
    timeline.dataset.uiConversationState = "succeeded";
    timeline.dataset.uiOperationId = "operation";
    timeline.innerHTML = `
      <article data-ui-conversation-row="user" data-ui-role="user">
        <div data-ui-rich-text><h1>${expected.heading}</h1><pre><code>${expected.code}</code></pre></div>
      </article>
      <article data-ui-conversation-row="assistant" data-ui-role="assistant">${expected.selectedResponse}</article>`;
    required('[data-ui-conversation-main]').prepend(timeline);
  });
  required('[data-ui-action="open-add-menu"]').addEventListener("click", () => {
    const existing = document.querySelector("[data-ui-add-menu]");
    if (existing !== null) {
      existing.remove();
      return;
    }
    const menu = document.createElement("div");
    menu.dataset.uiAddMenu = "";
    menu.innerHTML = '<button data-ui-action="attach-file">Attach</button>';
    document.body.append(menu);
  });
  required("[data-ui-session-search]").addEventListener("click", () => {
    const palette = document.createElement("section");
    palette.dataset.uiCommandPalette = "";
    palette.setAttribute("role", "dialog");
    palette.setAttribute("aria-label", "Commands");
    palette.innerHTML = `
      <button type="button" aria-label="Close commands" ${options.closeDisabled ? "disabled" : ""}>Close</button>
      <button type="button" data-ui-search-result="session:session">${expected.heading}</button>
      <button type="button" data-ui-search-result="shortcut:new">New conversation</button>
      ${options.leakBuiltinStatus ? '<button type="button" data-ui-command="assistant.status">Status</button>' : ""}`;
    palette.querySelector('button[aria-label="Close commands"]')?.addEventListener("click", () => {
      closures += 1;
      palette.remove();
    });
    required('[data-ui-assistant-shell]').append(palette);
  });

  const result = runWanexDesktopRendererProof(expected, () => ({
    async configure() {
      return {
        providerConfigured: true,
        providerEditedWithoutCredential: true,
        configuredProviderCount: 2,
        selectedEndpointId: "selected",
      };
    },
    async removeSelectedAndRunFallback() {
      return {
        activeProviderRemoved: true,
        fallbackProviderReady: true,
        fallbackModelId: expected.primaryModelId,
        fallbackModelResponseVisible: true,
      };
    },
  }), layoutFactory);
  return {
    result,
    get closures() { return closures; },
  };
}

function required<T extends HTMLElement = HTMLElement>(selector: string): T {
  const element = document.querySelector<T>(selector);
  if (element === null) throw new Error(`Missing proof fixture: ${selector}`);
  return element;
}

const expected = {
  source: "# Proof heading", heading: "Proof heading", code: "proof code",
  primaryBaseUrl: "https://primary.invalid", selectedBaseUrl: "https://selected.invalid",
  credential: "fixture-credential", primaryModelId: "primary", selectedDraftModelId: "draft",
  selectedModelId: "selected", selectedResponse: "Selected reply", fallbackResponse: "Fallback reply",
};

const layoutFactory: WanexDesktopRendererLayoutProofFactory = () => ({
  captureInitialLayout: () => emptyLayout,
  emptyInitialLayout: () => emptyLayout,
  intersectsViewport: () => true,
  isTimelineScrollOwner: () => true,
});
const emptyLayout = {
  viewportWidth: 0, viewportHeight: 0, shellTop: 0, shellBottom: 0, sidebarWidth: 0,
  timelineHeight: 0, composerDockHeight: 0, composerHeight: 0,
  shellStartsAtViewportTop: false, shellFitsViewport: false, noHorizontalOverflow: false,
  settingsTriggerFullyVisible: false, settingsPanelInitiallyClosed: false, sidebarVisible: false,
  composerFullyVisible: false, initialScrollPolicyValid: false,
};
