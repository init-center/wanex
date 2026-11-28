// @vitest-environment happy-dom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vite-plus/test";
import type { Snapshot } from "../src/application/model.js";
import { AppLanguageProvider } from "../src/i18n/provider.js";
import { PermissionSelector } from "../src/ui/composer/permissions.js";

let root: Root;
beforeEach(() => { vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true); root = createRoot(document.body.appendChild(document.createElement("div"))); });
afterEach(async () => { await act(async () => root.unmount()); document.body.replaceChildren(); vi.unstubAllGlobals(); });
function snapshot(sessionId = "session-one", revision = 1): Snapshot {
  return { conversation: { sessionId }, view: { workspaceFolders: { available: true, folders: [], recent: [], permissions: {
    hostId: "host-one", revision, preset: "workspace_edit", allowedPresets: ["read_only", "workspace_edit", "full_access"],
    execution: { commands: { available: true } },
  } } } } as unknown as Snapshot;
}
async function render(value: Snapshot, dispatch: () => Promise<boolean>) {
  await act(async () => root.render(<AppLanguageProvider locale="en"><PermissionSelector snapshot={value} busy={false} dispatch={dispatch} /></AppLanguageProvider>));
}
function button(selector: string): HTMLButtonElement {
  const node = document.querySelector<HTMLButtonElement>(selector);
  if (!node) throw new Error(`Missing ${selector}`);
  return node;
}
async function click(selector: string) { await act(async () => button(selector).click()); }
async function open() {
  await click("[data-ui-permission-selector]");
  await click('[data-ui-permission-mode="full_access"] button');
}
async function acknowledge() {
  await act(async () => document.querySelector<HTMLInputElement>('[data-ui-confirm-acknowledgement="full-access"] input')!.click());
}

it("keeps a rejected permission change visible inside the confirmation and retries only explicitly", async () => {
  const dispatch = vi.fn(async () => false);
  await render(snapshot(), dispatch);
  await open();
  expect(button('[data-ui-confirm-action="full-access"]').disabled).toBe(true);
  await acknowledge();
  await click('[data-ui-confirm-action="full-access"]');
  expect(document.querySelector('[data-ui-confirm-dialog="full-access"] [role="alert"]')?.textContent).toContain("could not be enabled");
  expect(dispatch).toHaveBeenCalledExactlyOnceWith({ type: "configure-workspace-permissions", input: {
    sessionId: "session-one", hostId: "host-one", expectedRevision: 1, preset: "full_access", confirmFullAccess: true,
  } });
  expect(button("[data-ui-permission-selector]").dataset.uiPermissionSelector).toBe("workspace_edit");
  dispatch.mockResolvedValueOnce(true);
  await click('[data-ui-confirm-action="full-access"]');
  expect(dispatch).toHaveBeenCalledTimes(2);
  expect(document.querySelector('[data-ui-confirm-dialog="full-access"]')?.hasAttribute("inert") ?? true).toBe(true);
});

it.each(["session", "revision"])("invalidates an acknowledged confirmation when its %s changes", async kind => {
  const dispatch = vi.fn(async () => true);
  await render(snapshot(), dispatch);
  await open(); await acknowledge();
  await render(kind === "session" ? snapshot("session-two") : snapshot("session-one", 2), dispatch);
  expect(document.querySelector('[data-ui-confirm-dialog="full-access"]')?.hasAttribute("inert") ?? true).toBe(true);
  expect(dispatch).not.toHaveBeenCalled();
  await open();
  expect(button('[data-ui-confirm-action="full-access"]').disabled).toBe(true);
});

it("does not settle an old permission request into a new session's confirmation", async () => {
  let finish!: (result: boolean) => void;
  const dispatch = vi.fn(() => new Promise<boolean>(resolve => { finish = resolve; }));
  await render(snapshot(), dispatch);
  await open(); await acknowledge();
  await act(async () => button('[data-ui-confirm-action="full-access"]').click());
  await render(snapshot("session-two"), dispatch);
  await open();
  await act(async () => finish(true));
  expect(document.querySelector('[data-ui-confirm-dialog="full-access"]')?.hasAttribute("inert")).toBe(false);
  expect(button('[data-ui-confirm-action="full-access"]').disabled).toBe(true);
  expect(dispatch).toHaveBeenCalledTimes(1);
});

it("admits one permission decision per confirmation and keeps transport failures local", async () => {
  let finish!: (result: boolean) => void;
  const dispatch = vi.fn(() => new Promise<boolean>(resolve => { finish = resolve; }));
  await render(snapshot(), dispatch); await open(); await acknowledge();
  await act(async () => { button('[data-ui-confirm-action="full-access"]').click(); button('[data-ui-confirm-action="full-access"]').click(); });
  expect(dispatch).toHaveBeenCalledTimes(1);
  await act(async () => finish(false));
  expect(button('[data-ui-confirm-action="full-access"]').disabled).toBe(false);
  dispatch.mockRejectedValueOnce(new Error("PRIVATE_PERMISSION_ERROR"));
  await click('[data-ui-confirm-action="full-access"]');
  expect(document.body.textContent).not.toContain("PRIVATE_PERMISSION_ERROR");
  expect(document.querySelector('[data-ui-confirm-dialog="full-access"] [role="alert"]')?.textContent).toContain("could not be enabled");
  expect(button('[data-ui-confirm-action="full-access"]').disabled).toBe(false);
});

it("describes unrestricted read-only command network access honestly on platforms without OS network isolation", async () => {
  const dispatch = vi.fn(async () => true);
  const windowsReadOnly = {
    conversation: { sessionId: "session-win" },
    view: {
      workspaceFolders: {
        available: true,
        folders: [],
        recent: [],
        permissions: {
          hostId: "host-win",
          revision: 1,
          preset: "read_only",
          allowedPresets: ["read_only", "workspace_edit", "full_access"],
          execution: {
            commands: { available: true },
            network: { approval: "selected_routes", commandAccess: "unrestricted" },
          },
        },
      },
    },
  } as unknown as Snapshot;
  await render(windowsReadOnly, dispatch);
  await click("[data-ui-permission-selector]");
  const readOnlyCopy = document.querySelector('[data-ui-permission-mode="read_only"] small')?.textContent ?? "";
  expect(readOnlyCopy).toContain("still access the network");
});
