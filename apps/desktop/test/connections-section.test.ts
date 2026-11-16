// @vitest-environment happy-dom

import { act, createElement, StrictMode, type ComponentProps } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vite-plus/test";
import type { DesktopServerProfile, SaveDesktopServerProfileInput } from "../src/server/profile.js";
import { ConnectionsSection } from "../src/renderer/server/connections.js";

let root: Root | undefined;
type Props = ComponentProps<typeof ConnectionsSection>;

beforeEach(() => vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true));

afterEach(async () => {
  await act(async () => root?.unmount());
  root = undefined;
  document.body.replaceChildren();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe("Connections settings section", () => {
  it("creates a server through the product-owned form and publishes the refreshed list", async () => {
    let profiles: readonly DesktopServerProfile[] = [];
    const saveProfile = vi.fn(async () => {
      profiles = [profile];
      return profile;
    });
    const onProfilesChanged = vi.fn();
    await mount({
      profiles,
      saveProfile,
      listProfiles: async () => profiles,
      onProfilesChanged,
    });

    await click('[data-ui-server-profile-action="add"]');
    await input('[data-ui-server-profile-field="profile-id"]', profile.profileId);
    await input('[data-ui-server-profile-field="name"]', profile.name);
    await input('[data-ui-server-profile-field="server-url"]', profile.serverUrl);
    await input('[data-ui-server-profile-field="credential"]', "secret-value");
    await act(async () => required<HTMLFormElement>("[data-ui-server-profile-form]").requestSubmit());

    expect(saveProfile).toHaveBeenCalledWith({
      profileId: profile.profileId,
      name: profile.name,
      serverUrl: profile.serverUrl,
      credential: "secret-value",
    });
    expect(onProfilesChanged).toHaveBeenCalledWith([profile]);
    expect(document.querySelector("[data-ui-server-profile-form]")).toBeNull();
    expect(document.body.textContent).not.toContain("secret-value");
  });

  it("keeps the list mounted and protects unsaved credentials behind a discard confirmation", async () => {
    await mount({ profiles: [profile], listProfiles: async () => [profile], onProfilesChanged: vi.fn() });
    const list = required('.connections-list');
    await click('[data-ui-server-profile-action="add"]');
    await input('[data-ui-server-profile-field="credential"]', "draft-secret");
    expect(required('.connections-list')).toBe(list);
    await click('[data-ui-server-profile-form] .server-profile-actions > button[type="button"]');
    expect(document.activeElement).toBe(required('[data-ui-settings-cancel-action="connection-discard"]'));
    await act(async () => required<HTMLElement>('[data-ui-editor-dialog]').focus());
    expect(document.activeElement).toBe(required('[data-ui-settings-confirmation="connection-discard"]'));
    await click('[data-ui-settings-cancel-action="connection-discard"]');
    expect(required<HTMLInputElement>('[data-ui-server-profile-field="credential"]').value).toBe("draft-secret");
    await click('[data-ui-server-profile-form] .server-profile-actions > button[type="button"]');
    await click('[data-ui-settings-confirm-action="connection-discard"]');
    expect(document.querySelector('[data-ui-editor-dialog]')).toBeNull();
    expect(required('.connections-list')).toBe(list);
    expect(document.activeElement).toBe(required('[data-ui-server-profile-action="add"]'));
  });

  it("retains a rejected save draft for explicit retry, without exposing the credential in feedback", async () => {
    const saveProfile = vi.fn<NonNullable<Parameters<typeof mount>[0]["saveProfile"]>>()
      .mockRejectedValueOnce(new Error("Write failed")).mockResolvedValueOnce(profile);
    await mount({ profiles: [], listProfiles: async () => [profile], saveProfile, onProfilesChanged: vi.fn() });
    await click('[data-ui-server-profile-action="add"]');
    await input('[data-ui-server-profile-field="name"]', profile.name);
    await input('[data-ui-server-profile-field="server-url"]', profile.serverUrl);
    await input('[data-ui-server-profile-field="credential"]', "retry-secret");
    const form = required<HTMLFormElement>('[data-ui-server-profile-form]');
    await act(async () => form.requestSubmit());
    expect(required<HTMLInputElement>('[data-ui-server-profile-field="credential"]').value).toBe("retry-secret");
    expect(required('[role="alert"]').textContent).not.toContain("retry-secret");
    expect(saveProfile).toHaveBeenCalledTimes(1);
    await act(async () => form.requestSubmit());
    expect(saveProfile).toHaveBeenCalledTimes(2);
    expect(saveProfile.mock.calls[1]).toEqual(saveProfile.mock.calls[0]);
    expect(document.querySelector('[data-ui-server-profile-form]')).toBeNull();
  });

  it("clears an acknowledged credential before readback settles and retries only that read", async () => {
    const readback = deferred<readonly DesktopServerProfile[]>();
    const saveProfile = vi.fn(async () => profile);
    const listProfiles = vi.fn<() => Promise<readonly DesktopServerProfile[]>>()
      .mockImplementationOnce(() => readback.promise).mockResolvedValueOnce([profile]);
    await mount({ profiles: [profile], listProfiles, saveProfile, onProfilesChanged: vi.fn() });
    await click('[data-ui-server-profile-action="edit"]');
    await input('[data-ui-server-profile-field="credential"]', "replace-secret");
    const form = required<HTMLFormElement>('[data-ui-server-profile-form]');
    await act(async () => { form.requestSubmit(); form.requestSubmit(); });
    expect(saveProfile).toHaveBeenCalledTimes(1);
    expect(required<HTMLInputElement>('[data-ui-server-profile-field="credential"]').value).toBe("");
    await act(async () => readback.reject(new Error("Readback failed")));
    expect(required<HTMLButtonElement>('button[type="submit"]').disabled).toBe(true);
    expect(document.activeElement).toBe(required('[role="alert"] button'));
    await click('[role="alert"] button');
    expect(saveProfile).toHaveBeenCalledTimes(1);
    expect(listProfiles).toHaveBeenCalledTimes(2);
    expect(document.querySelector('[data-ui-server-profile-form]')).toBeNull();
  });

  it("does not publish a late save acknowledgement or readback to a replacement Client", async () => {
    const held = deferred<DesktopServerProfile>();
    const listProfiles = vi.fn(async () => [profile]);
    const props = await mount({ profiles: [profile], listProfiles, saveProfile: async () => held.promise, onProfilesChanged: vi.fn() });
    await click('[data-ui-server-profile-action="edit"]');
    await input('[data-ui-server-profile-field="credential"]', "obsolete-secret");
    await act(async () => required<HTMLFormElement>('[data-ui-server-profile-form]').requestSubmit());
    await render({ ...props, client: { ...props.client } });
    await click('[data-ui-server-profile-action="add"]');
    await input('[data-ui-server-profile-field="credential"]', "new-secret");
    await act(async () => held.resolve(profile));
    expect(listProfiles).not.toHaveBeenCalled();
    expect(required<HTMLInputElement>('[data-ui-server-profile-field="credential"]').value).toBe("new-secret");
  });

  it("requires visible confirmation before removing the selected server", async () => {
    let profiles: readonly DesktopServerProfile[] = [profile];
    const removeProfile = vi.fn(async () => { profiles = []; });
    const onProfilesChanged = vi.fn();
    await mount({
      profiles,
      removeProfile,
      listProfiles: async () => profiles,
      onProfilesChanged,
    });

    await click('[data-ui-server-profile-action="remove"]');
    expect(removeProfile).not.toHaveBeenCalled();
    expect(document.querySelector('[data-ui-settings-confirm-action="connection-remove"]')).not.toBeNull();
    await click('[data-ui-settings-confirm-action="connection-remove"]');

    expect(removeProfile).toHaveBeenCalledWith(profile.profileId);
    expect(onProfilesChanged).toHaveBeenCalledWith([]);
  });

  it("focuses the safe removal cancellation and returns to its restored trigger", async () => {
    await mount({ profiles: [profile], listProfiles: async () => [profile], onProfilesChanged: vi.fn() });
    await click('[data-ui-server-profile-action="remove"]');
    expect(document.activeElement).toBe(required('[data-ui-settings-cancel-action="connection-remove"]'));
    await click('[data-ui-settings-cancel-action="connection-remove"]');
    expect(document.activeElement).toBe(required('[data-ui-server-profile-action="more"]'));
    await click('[data-ui-server-profile-action="add"]');
    expect(document.activeElement).toBe(required('[data-ui-server-profile-field="name"]'));
    await click('[data-ui-server-profile-form] .server-profile-actions > button[type="button"]');
    expect(document.activeElement).toBe(required('[data-ui-server-profile-action="add"]'));
    await click('[data-ui-server-profile-action="edit"]');
    expect(document.activeElement).toBe(required('[data-ui-server-profile-field="name"]'));
  });

  it("keeps row menus bound to their server and restores focus after cancelling its editor", async () => {
    const second = { ...profile, profileId: "second", name: "Second server", serverUrl: "https://second.example/" };
    const removeProfile = vi.fn(async () => {});
    await mount({ profiles: [profile, second], listProfiles: async () => [profile, second], removeProfile, onProfilesChanged: vi.fn() });
    const trigger = '[data-ui-server-profile="second"] [data-ui-server-profile-action="more"]';
    await click(trigger);
    await click('[data-ui-server-profile-action="edit"]');
    expect(required<HTMLInputElement>('[data-ui-server-profile-field="name"]').value).toBe(second.name);
    expect(required<HTMLInputElement>('[data-ui-server-profile-field="profile-id"]').value).toBe(second.profileId);
    expect(document.querySelector('.connections-list')).not.toBeNull();
    await click('[data-ui-server-profile-form] .server-profile-actions > button[type="button"]');
    expect(document.activeElement).toBe(required(trigger));
    await click(trigger);
    await click('[data-ui-server-profile-action="remove"]');
    expect(required('[data-ui-settings-confirmation="connection-remove"]').textContent).toContain(second.name);
    expect(removeProfile).not.toHaveBeenCalled();
    await click('[data-ui-settings-confirm-action="connection-remove"]');
    expect(removeProfile).toHaveBeenCalledExactlyOnceWith(second.profileId);
  });

  it("fences duplicate writes and reports pending state to the Settings navigation owner", async () => {
    const held = deferred<void>();
    const removeProfile = vi.fn(async () => held.promise);
    const onPendingChange = vi.fn();
    await mount({ profiles: [profile], listProfiles: async () => [], removeProfile, onProfilesChanged: vi.fn(), onPendingChange });
    onPendingChange.mockClear();
    await click('[data-ui-server-profile-action="remove"]');
    const confirm = required<HTMLButtonElement>('[data-ui-settings-confirm-action="connection-remove"]');
    const cancel = required<HTMLButtonElement>('[data-ui-settings-cancel-action="connection-remove"]');
    await act(async () => { confirm.focus(); confirm.click(); confirm.click(); cancel.click(); });
    expect(removeProfile).toHaveBeenCalledTimes(1);
    expect(confirm.isConnected).toBe(true);
    expect(onPendingChange).toHaveBeenCalledExactlyOnceWith(true);
    expect(document.activeElement).toBe(required('[data-ui-settings-confirmation="connection-remove"]'));
    expect(required('[data-ui-connections-section]').getAttribute("aria-busy")).toBe("true");
    await act(async () => required('[data-ui-settings-confirmation="connection-remove"]').dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true })));
    expect(confirm.isConnected).toBe(true);
    await act(async () => held.resolve());
    expect(onPendingChange).toHaveBeenLastCalledWith(false);
    expect(document.activeElement).toBe(required('[data-ui-server-profile-action="add"]'));
  });

  it("consumes Escape for an inner editor or confirmation and lets Settings own ordinary back navigation", async () => {
    await mount({ profiles: [profile], listProfiles: async () => [profile], onProfilesChanged: vi.fn() });
    const escape = () => {
      const event = new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true });
      (document.querySelector('[data-ui-settings-confirmation="connection-remove"]') ?? document.querySelector('[data-ui-editor-dialog]') ?? required('[data-ui-connections-section]')).dispatchEvent(event);
      return event;
    };
    await click('[data-ui-server-profile-action="add"]');
    await act(async () => { expect(escape().defaultPrevented).toBe(true); });
    expect(document.querySelector('[data-ui-server-profile-form]')).toBeNull();
    expect(document.activeElement).toBe(required('[data-ui-server-profile-action="add"]'));
    await click('[data-ui-server-profile-action="remove"]');
    await act(async () => { expect(escape().defaultPrevented).toBe(true); });
    expect(document.querySelector('[data-ui-settings-confirm-action="connection-remove"]')).toBeNull();
    await act(async () => { expect(escape().defaultPrevented).toBe(false); });
  });

  it.each(["write", "readback"])("keeps a %s failure explicit without automatically repeating the write", async (stage) => {
    const removeProfile = vi.fn(async () => { if (stage === "write") throw new Error("Write failed"); });
    const listProfiles = vi.fn(async () => { throw new Error("Readback failed"); });
    const onProfilesChanged = vi.fn();
    await mount({ profiles: [profile], listProfiles, removeProfile, onProfilesChanged });
    await click('[data-ui-server-profile-action="remove"]');
    const confirm = required<HTMLButtonElement>('[data-ui-settings-confirm-action="connection-remove"]');
    confirm.focus();
    await click('[data-ui-settings-confirm-action="connection-remove"]');
    expect(required('[role="alert"]').textContent).toContain(stage === "write" ? "Write failed" : "Readback failed");
    expect(removeProfile).toHaveBeenCalledTimes(1);
    expect(listProfiles).toHaveBeenCalledTimes(stage === "write" ? 0 : 1);
    expect(onProfilesChanged).not.toHaveBeenCalled();
    expect(confirm.disabled).toBe(stage === "readback");
    expect(document.activeElement).toBe(stage === "write" ? confirm : required('[role="alert"] button'));
  });

  it("retries only list readback after a successful write and does not resend the mutation", async () => {
    const removeProfile = vi.fn(async () => {});
    const listProfiles = vi.fn<() => Promise<readonly DesktopServerProfile[]>>()
      .mockRejectedValueOnce(new Error("Readback failed"))
      .mockResolvedValueOnce([]);
    const onProfilesChanged = vi.fn();
    await mount({ profiles: [profile], listProfiles, removeProfile, onProfilesChanged });
    await click('[data-ui-server-profile-action="remove"]');
    await click('[data-ui-settings-confirm-action="connection-remove"]');
    expect(required('[role="alert"]').textContent).toContain("Server updated");
    await click('[role="alert"] button');
    expect(removeProfile).toHaveBeenCalledTimes(1);
    expect(listProfiles).toHaveBeenCalledTimes(2);
    expect(onProfilesChanged).toHaveBeenCalledExactlyOnceWith([]);
    expect(document.querySelector('[role="alert"]')).toBeNull();
  });

  it.each(["unmount", "client"])("ignores a write completion after %s without starting stale readback", async (lifetime) => {
    const held = deferred<void>();
    const listProfiles = vi.fn(async () => []);
    const onProfilesChanged = vi.fn();
    const props = await mount({ profiles: [profile], listProfiles, removeProfile: async () => held.promise, onProfilesChanged });
    await click('[data-ui-server-profile-action="remove"]');
    await click('[data-ui-settings-confirm-action="connection-remove"]');
    if (lifetime === "unmount") await unmount();
    else await render({ ...props, client: { ...props.client, listProfiles: async () => [profile] } });
    await act(async () => held.resolve());
    expect(listProfiles).not.toHaveBeenCalled();
    expect(onProfilesChanged).not.toHaveBeenCalled();
    if (lifetime === "client") expect(required<HTMLButtonElement>('[data-ui-server-profile-action="add"]').disabled).toBe(false);
  });

  it.each(["unmount", "client"])("ignores readback completion after %s", async (lifetime) => {
    const held = deferred<readonly DesktopServerProfile[]>();
    const onProfilesChanged = vi.fn();
    const props = await mount({ profiles: [profile], listProfiles: async () => held.promise, onProfilesChanged });
    await click('[data-ui-server-profile-action="remove"]');
    await click('[data-ui-settings-confirm-action="connection-remove"]');
    if (lifetime === "unmount") await unmount();
    else await render({ ...props, client: { ...props.client, listProfiles: async () => [profile] } });
    await act(async () => held.resolve([]));
    expect(onProfilesChanged).not.toHaveBeenCalled();
  });

  it("does not publish an obsolete error into the replacement client", async () => {
    const held = deferred<void>();
    const props = await mount({ profiles: [profile], listProfiles: async () => [], removeProfile: async () => held.promise, onProfilesChanged: vi.fn() });
    await click('[data-ui-server-profile-action="remove"]');
    await click('[data-ui-settings-confirm-action="connection-remove"]');
    await render({ ...props, client: { ...props.client } });
    await act(async () => held.reject(new Error("Obsolete failure")));
    expect(document.querySelector('[role="alert"]')).toBeNull();
  });
});

async function mount(overrides: {
  readonly profiles: readonly DesktopServerProfile[];
  readonly listProfiles: () => Promise<readonly DesktopServerProfile[]>;
  readonly saveProfile?: (input: SaveDesktopServerProfileInput) => Promise<DesktopServerProfile>;
  readonly removeProfile?: (profileId: string) => Promise<void>;
  readonly onProfilesChanged: (profiles: readonly DesktopServerProfile[]) => void;
  readonly onPendingChange?: (pending: boolean) => void;
}): Promise<Props> {
  const host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
  const props: Props = {
      client: {
        listProfiles: overrides.listProfiles,
        saveProfile: overrides.saveProfile ?? (async () => profile),
        removeProfile: overrides.removeProfile ?? (async () => {}),
      },
      profiles: overrides.profiles,
      loading: false,
      loadError: undefined,
      onProfilesChanged: overrides.onProfilesChanged,
      onPendingChange: overrides.onPendingChange ?? (() => {}),
  };
  await render(props);
  return props;
}

async function render(props: Props): Promise<void> {
  await act(async () => root?.render(createElement(StrictMode, null, createElement(ConnectionsSection, props))));
}

async function unmount(): Promise<void> {
  await act(async () => root?.unmount());
  root = undefined;
}

function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (reason: Error) => void;
  const promise = new Promise<T>((done, fail) => { resolve = done; reject = fail; });
  return { promise, resolve, reject };
}

async function click(selector: string): Promise<void> {
  if (['[data-ui-server-profile-action="edit"]', '[data-ui-server-profile-action="remove"]'].includes(selector) && !document.querySelector(selector)) {
    await act(async () => required<HTMLButtonElement>('[data-ui-server-profile-action="more"]').click());
  }
  await act(async () => required<HTMLButtonElement>(selector).click());
}

async function input(selector: string, value: string): Promise<void> {
  const control = required<HTMLInputElement>(selector);
  await act(async () => {
    const descriptor = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value");
    descriptor?.set?.call(control, value);
    control.dispatchEvent(new Event("input", { bubbles: true }));
    control.dispatchEvent(new Event("change", { bubbles: true }));
  });
}

function required<T extends Element>(selector: string): T {
  const value = document.querySelector(selector);
  if (value === null) throw new Error(`missing test element: ${selector}`);
  return value as T;
}

const profile: DesktopServerProfile = {
  profileId: "office",
  name: "Office",
  serverUrl: "https://office.example/",
  credentialConfigured: true,
  createdAt: 1,
  updatedAt: 1,
};
