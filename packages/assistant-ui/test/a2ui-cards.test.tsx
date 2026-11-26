// @vitest-environment happy-dom
import { createHash } from "node:crypto";
import { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, describe, expect, it, vi } from "vite-plus/test";
import { A2UI_MEDIA_TYPE, normalizeA2uiCardInput, parseCardActionMessage } from "@wanex/assistant/ui-cards";
import type { Client } from "../src/client/contracts.js";
import { AppLanguageProvider } from "../src/i18n/provider.js";
import { A2uiCard } from "../src/ui/cards/a2ui-card.js";
import { CardActionBubble } from "../src/ui/cards/card-action-bubble.js";
import { CardInteractionContext, PopoutCardContext } from "../src/ui/cards/card-context.js";
import { ResultReaderContext } from "../src/ui/resources/results.js";

afterEach(() => {
  vi.unstubAllGlobals();
  document.body.innerHTML = "";
});

async function flushUi(ticks = 6): Promise<void> {
  for (let i = 0; i < ticks; i += 1) {
    await act(async () => {
      await new Promise((r) => setTimeout(r, 15));
    });
  }
}

function setControlValue(el: HTMLInputElement | HTMLSelectElement, value: string): void {
  const proto =
    el instanceof HTMLSelectElement ? HTMLSelectElement.prototype : HTMLInputElement.prototype;
  const setter = Object.getOwnPropertyDescriptor(proto, "value")?.set;
  setter?.call(el, value);
  el.dispatchEvent(new Event("input", { bubbles: true }));
  el.dispatchEvent(new Event("change", { bubbles: true }));
}

function createCardFixture(docInput: unknown) {
  const doc = normalizeA2uiCardInput(docInput);
  const bytes = Buffer.from(JSON.stringify(doc), "utf8");
  const sha256 = createHash("sha256").update(bytes).digest("hex");
  return {
    doc,
    bytes,
    resource: {
      resourceId: "res_card_1",
      sha256,
      sizeBytes: bytes.byteLength,
      kind: "artifact" as const,
      mediaType: A2UI_MEDIA_TYPE,
      label: doc.title,
    },
  };
}

function createMockClient(
  resource: ReturnType<typeof createCardFixture>["resource"],
  deliveredBytes: Buffer,
  sessionId = "ses_1",
) {
  const release = vi.fn(async () => {});
  const prepare = vi.fn(async () => ({
    url: "https://delivery.local/card.a2ui",
    token: "tok_1",
    resourceId: resource.resourceId,
    sha256: resource.sha256,
    sizeBytes: resource.sizeBytes,
    resourceKind: resource.kind,
    mediaType: resource.mediaType,
    purpose: "preview" as const,
    sessionId,
    expiresAt: Date.now() + 60_000,
  }));

  vi.stubGlobal(
    "fetch",
    vi.fn(async () => {
      const stream = new ReadableStream<Uint8Array>({
        start(controller) {
          controller.enqueue(new Uint8Array(deliveredBytes));
          controller.close();
        },
      });
      return new Response(stream, { status: 200 });
    }),
  );

  const client = {
    prepareResourceDelivery: prepare,
    releaseResourceDelivery: release,
  } as unknown as Client;

  return { client, prepare, release };
}

describe("A2uiCard and CardFrame", () => {
  it("renders Lunar catalog components, updates DataModel locally, and submits structured action on Button click", async () => {
    vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
    const fixture = createCardFixture({
      title: "Deployment Estimator",
      subtitle: "Configure cluster",
      components: [
        { id: "root", type: "Column", children: ["metrics", "tabs", "form", "actions"] },
        {
          id: "metrics",
          type: "Grid",
          columns: 2,
          children: ["replicasMetric", "tierBadge"],
        },
        {
          id: "replicasMetric",
          type: "Metric",
          label: "Replicas",
          bind: "/form/replicas",
          unit: "pods",
          delta: "+2",
          deltaTone: "positive",
        },
        { id: "tierBadge", type: "Badge", bind: "/form/tier", tone: "accent" },
        {
          id: "tabs",
          type: "Tabs",
          tabs: [
            { id: "tableTab", label: "Regions", childId: "regionsTable" },
            { id: "chartTab", label: "Latency", childId: "latencyChart" },
          ],
        },
        {
          id: "regionsTable",
          type: "Table",
          searchable: true,
          columns: [
            { key: "region", label: "Region", sortable: true },
            { key: "latency", label: "Latency", sortable: true },
          ],
          rows: [
            { region: "us-east", latency: 25 },
            { region: "eu-west", latency: 18 },
          ],
        },
        {
          id: "latencyChart",
          type: "Chart",
          chartType: "bar",
          title: "Regional p95",
          data: [
            { label: "us-east", value: 25 },
            { label: "eu-west", value: 18 },
          ],
        },
        {
          id: "form",
          type: "Card",
          title: "Options",
          children: ["nameField", "tierSelect", "replicaSlider", "haToggle", "div"],
        },
        { id: "nameField", type: "TextField", label: "Cluster Name", bind: "/form/name" },
        {
          id: "tierSelect",
          type: "Select",
          label: "Tier",
          bind: "/form/tier",
          options: [
            { value: "standard", label: "Standard" },
            { value: "enterprise", label: "Enterprise" },
          ],
        },
        {
          id: "replicaSlider",
          type: "Slider",
          label: "Replica Count",
          bind: "/form/replicas",
          min: 1,
          max: 10,
          step: 1,
          unit: "pods",
        },
        { id: "haToggle", type: "Toggle", label: "Multi-AZ", bind: "/form/multiAz" },
        { id: "div", type: "Divider", label: "Confirm" },
        {
          id: "actions",
          type: "Row",
          children: ["applyBtn"],
        },
        {
          id: "applyBtn",
          type: "Button",
          label: "Apply Cluster",
          action: "apply_cluster",
          variant: "primary",
          payload: { env: "staging" },
        },
      ],
      dataModel: {
        form: {
          name: "api-prod",
          tier: "standard",
          replicas: 3,
          multiAz: false,
        },
      },
    });

    const { client, release } = createMockClient(fixture.resource, fixture.bytes, "ses_1");
    const submitCardMessage = vi.fn(async (_text: string, _sessionId: string) => {});
    const openResult = vi.fn();
    const openCardPopout = vi.fn();

    const host = document.createElement("div");
    document.body.append(host);
    const root = createRoot(host);

    await act(async () => {
      root.render(
        <AppLanguageProvider locale="en">
          <ResultReaderContext.Provider value={openResult}>
            <PopoutCardContext.Provider value={{ openCardPopout }}>
              <CardInteractionContext.Provider
                value={{
                  activeSessionId: "ses_1",
                  conversationBusy: false,
                  submitCardMessage,
                }}
              >
                <A2uiCard client={client} resource={fixture.resource} sessionId="ses_1" />
              </CardInteractionContext.Provider>
            </PopoutCardContext.Provider>
          </ResultReaderContext.Provider>
        </AppLanguageProvider>,
      );
    });
    await flushUi();

    expect(host.textContent).toContain("Deployment Estimator");
    expect(host.textContent).toContain("us-east");
    expect(host.querySelector("[data-ui-card-floating-actions]")).toBeTruthy();
    expect(host.querySelector("[data-ui-card-badge]")).toBeNull();
    expect(host.querySelector("h4")?.textContent).toBe("Deployment Estimator");
    expect(release).toHaveBeenCalledTimes(1);

    // Local DataModel reactivity: slider updates Metric live with zero submits
    const slider = host.querySelector('input[type="range"]') as HTMLInputElement;
    await act(async () => {
      setControlValue(slider, "7");
    });
    expect(host.querySelector('[data-ui-a2ui-metric="replicasMetric"]')?.textContent).toContain("7");
    expect(submitCardMessage).not.toHaveBeenCalled();

    // Lunar Select primitive (not native <select>) & Lunar Switch updates
    expect(host.querySelector("select")).toBeNull();
    const selectTrigger = host.querySelector('[data-ui-select="tierSelect"]') as HTMLButtonElement;
    expect(selectTrigger).toBeTruthy();
    await act(async () => {
      selectTrigger.click();
    });
    await flushUi(2);
    const enterpriseOpt = document.querySelector('[data-ui-select-option="enterprise"]') as HTMLElement;
    expect(enterpriseOpt).toBeTruthy();
    const toggle = host.querySelector('input[role="switch"]') as HTMLInputElement;
    await act(async () => {
      enterpriseOpt.click();
      toggle.click();
    });
    expect(submitCardMessage).not.toHaveBeenCalled();

    // Table search filters locally
    const search = host.querySelector('input[type="search"]') as HTMLInputElement;
    await act(async () => {
      setControlValue(search, "eu-west");
    });
    expect(host.textContent).not.toContain("us-east");
    expect(host.textContent).toContain("eu-west");

    // Tabs switch locally to SVG chart
    const latencyTab = [...host.querySelectorAll('[role="tab"]')].find((el) =>
      el.textContent?.includes("Latency"),
    ) as HTMLButtonElement;
    await act(async () => {
      latencyTab.click();
    });
    expect(host.querySelector('[data-ui-a2ui-chart="bar"] svg')).toBeTruthy();

    // Expand and Pop-out buttons invoke their handlers
    const expandBtn = host.querySelector('[data-ui-card-action="expand"]') as HTMLButtonElement;
    const popoutBtn = host.querySelector('[data-ui-card-action="popout"]') as HTMLButtonElement;
    await act(async () => {
      expandBtn.click();
      popoutBtn.click();
    });
    expect(openResult).toHaveBeenCalledTimes(1);
    expect(openCardPopout).toHaveBeenCalledWith(
      expect.objectContaining({
        protocol: "a2ui",
        sessionId: "ses_1",
        resourceId: fixture.resource.resourceId,
      }),
    );

    // Explicit Button click dispatches structured message with updated local dataModel
    const submitBtn = host.querySelector('[data-ui-a2ui-button="apply_cluster"]') as HTMLButtonElement;
    await act(async () => {
      submitBtn.click();
    });
    expect(submitCardMessage).toHaveBeenCalledTimes(1);
    const [submittedText, submittedSessionId] = submitCardMessage.mock.calls[0]!;
    expect(submittedSessionId).toBe("ses_1");
    expect(submittedText).toContain("[Card Action: Deployment Estimator · Apply Cluster]");
    expect(submittedText).toContain('"replicas":7');
    expect(submittedText).toContain('"tier":"enterprise"');
    expect(submittedText).toContain('"multiAz":true');

    await act(async () => {
      root.unmount();
    });
  });

  it("rejects tampered card bytes whose SHA-256 does not match resource evidence", async () => {
    vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
    const fixture = createCardFixture({
      title: "Safe Card",
      components: [{ id: "root", type: "Text", text: "Hello" }],
    });
    const tampered = Buffer.from(fixture.bytes);
    tampered[tampered.length - 2] = tampered[tampered.length - 2]! ^ 0x01;

    const { client } = createMockClient(fixture.resource, tampered, "ses_1");
    const host = document.createElement("div");
    document.body.append(host);
    const root = createRoot(host);

    await act(async () => {
      root.render(
        <AppLanguageProvider locale="en">
          <A2uiCard client={client} resource={fixture.resource} sessionId="ses_1" />
        </AppLanguageProvider>,
      );
    });
    await flushUi();

    expect(host.querySelector('[data-ui-card-error]')).toBeTruthy();
    expect(host.textContent).toContain("Could not load this interactive card.");

    await act(async () => {
      root.unmount();
    });
  });

  it("disables submit buttons when active session mismatches or conversation is busy", async () => {
    vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
    const fixture = createCardFixture({
      title: "Guarded Card",
      components: [{ id: "root", type: "Button", label: "Send", action: "send" }],
    });
    const { client } = createMockClient(fixture.resource, fixture.bytes, "ses_old");
    const submitCardMessage = vi.fn();

    const host = document.createElement("div");
    document.body.append(host);
    const root = createRoot(host);

    await act(async () => {
      root.render(
        <AppLanguageProvider locale="en">
          <CardInteractionContext.Provider
            value={{
              activeSessionId: "ses_current",
              conversationBusy: false,
              submitCardMessage,
            }}
          >
            <A2uiCard client={client} resource={fixture.resource} sessionId="ses_old" />
          </CardInteractionContext.Provider>
        </AppLanguageProvider>,
      );
    });
    await flushUi();

    const btn = host.querySelector('[data-ui-a2ui-button="send"]') as HTMLButtonElement;
    expect(btn.disabled).toBe(true);

    await act(async () => {
      root.unmount();
    });
  });

  it("locks one-shot (once: true) cards after submission and honors durable submittedCardKeys", async () => {
    vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
    const fixture = createCardFixture({
      title: "Approve Release",
      components: [
        { id: "root", type: "Column", children: ["notes", "approve"] },
        { id: "notes", type: "TextField", label: "Notes", bind: "/notes" },
        { id: "approve", type: "Button", label: "Approve", action: "approve", variant: "primary", once: true },
      ],
      dataModel: { notes: "Ready" },
    });
    const { client } = createMockClient(fixture.resource, fixture.bytes, "ses_1");
    const submitCardMessage = vi.fn(async (_text: string, _sessionId: string) => {});

    const host = document.createElement("div");
    document.body.append(host);
    const root = createRoot(host);

    await act(async () => {
      root.render(
        <AppLanguageProvider locale="en">
          <CardInteractionContext.Provider
            value={{
              activeSessionId: "ses_1",
              conversationBusy: false,
              submitCardMessage,
            }}
          >
            <A2uiCard client={client} resource={fixture.resource} sessionId="ses_1" />
          </CardInteractionContext.Provider>
        </AppLanguageProvider>,
      );
    });
    await flushUi();

    const btn = host.querySelector('[data-ui-a2ui-button="approve"]') as HTMLButtonElement;
    expect(btn.disabled).toBe(false);

    await act(async () => {
      btn.click();
    });
    expect(submitCardMessage).toHaveBeenCalledTimes(1);
    expect(btn.disabled).toBe(true);
    expect(btn.dataset.committed).toBe("true");
    expect((host.querySelector("input") as HTMLInputElement).disabled).toBe(true);

    // Clicking again does nothing
    await act(async () => {
      btn.click();
    });
    expect(submitCardMessage).toHaveBeenCalledTimes(1);

    // Durable re-mount with submittedCardKeys starts locked immediately
    await act(async () => {
      root.render(
        <AppLanguageProvider locale="en">
          <CardInteractionContext.Provider
            value={{
              activeSessionId: "ses_1",
              conversationBusy: false,
              submittedCardKeys: new Set([`resource:${fixture.resource.resourceId}`]),
              submitCardMessage,
            }}
          >
            <A2uiCard client={client} resource={fixture.resource} sessionId="ses_1" />
          </CardInteractionContext.Provider>
        </AppLanguageProvider>,
      );
    });
    await flushUi();

    const relockedBtn = host.querySelector('[data-ui-a2ui-button="approve"]') as HTMLButtonElement;
    expect(relockedBtn.disabled).toBe(true);
    expect(relockedBtn.dataset.committed).toBe("true");

    // Verify CardActionBubble renders clean human-readable chips instead of raw JSON
    const parsedAction = parseCardActionMessage(submitCardMessage.mock.calls[0]![0]);
    expect(parsedAction).toBeDefined();
    await act(async () => {
      root.render(
        <AppLanguageProvider locale="en">
          <CardActionBubble action={parsedAction!} />
        </AppLanguageProvider>,
      );
    });
    expect(host.textContent).toContain("Approve Release");
    expect(host.textContent).toContain("Approve");
    expect(host.textContent).toContain("Notes");
    expect(host.textContent).toContain("Ready");
    expect(host.textContent).not.toContain('"surfaceId"');

    await act(async () => {
      root.unmount();
    });
  });

  it("hydrates verified A2UI payload synchronously from cache and preserves edited dataModel across remounts", async () => {
    vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
    const fixture = createCardFixture({
      surfaceId: "cached_form",
      title: "Draft Preferences",
      components: [
        { id: "root", type: "Column", children: ["note"] },
        { id: "note", type: "TextField", label: "Note", bind: "/note" },
      ],
      dataModel: { note: "Initial" },
    });
    const { client, prepare } = createMockClient(fixture.resource, fixture.bytes, "ses_cache");
    const host = document.createElement("div");
    document.body.append(host);
    const root = createRoot(host);

    await act(async () => {
      root.render(
        <AppLanguageProvider locale="en">
          <A2uiCard client={client} resource={fixture.resource} sessionId="ses_cache" />
        </AppLanguageProvider>,
      );
    });
    await flushUi();
    expect(prepare).toHaveBeenCalledTimes(1);

    const input = host.querySelector("input") as HTMLInputElement;
    expect(input.value).toBe("Initial");
    await act(async () => {
      const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")?.set;
      setter?.call(input, "Edited before switching");
      input.dispatchEvent(new Event("input", { bubbles: true }));
    });
    expect(input.value).toBe("Edited before switching");

    // Unmount and remount: instant sync render with zero loading flash, zero duplicate fetch, preserved dataModel!
    await act(async () => {
      root.render(<div />);
    });
    await act(async () => {
      root.render(
        <AppLanguageProvider locale="en">
          <A2uiCard client={client} resource={fixture.resource} sessionId="ses_cache" />
        </AppLanguageProvider>,
      );
    });

    expect(host.querySelector("[data-ui-card-loading]")).toBeNull();
    expect(prepare).toHaveBeenCalledTimes(1);
    const remountedInput = host.querySelector("input") as HTMLInputElement;
    expect(remountedInput).toBeTruthy();
    expect(remountedInput.value).toBe("Edited before switching");

    await act(async () => {
      root.unmount();
    });
  });
});
