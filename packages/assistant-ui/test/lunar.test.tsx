// @vitest-environment happy-dom
import { act } from "react";
import { createRoot } from "react-dom/client";
import { renderToStaticMarkup } from "react-dom/server";
import { expect, it, vi } from "vite-plus/test";
import { AppLanguageProvider } from "../src/i18n/provider.js";
import { AppearanceSection } from "../src/ui/settings/appearance.js";
import { Assistant, ModelChip, Sliders, UsersRound } from "../src/ui/icons/index.js";
import { groupSidebarSessions } from "../src/ui/navigation/recency.js";
import type { Snapshot } from "../src/application/model.js";

it("uses the approved palette without changing native mode, density, locale or the focused control", async () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  const host = document.createElement("div"); document.body.append(host);
  const root = createRoot(host), dispatch = vi.fn(async () => true);
  const snapshot = { view: { theme: "system", palette: "moon", density: "comfortable" } } as unknown as Snapshot;
  const view = (locale: "en" | "zh-CN") => <AppLanguageProvider locale={locale}><AppearanceSection snapshot={snapshot} dispatch={dispatch} /></AppLanguageProvider>;
  try {
    await act(async () => root.render(view("en")));
    const palettes = host.querySelectorAll('[data-ui-preference="palette"]');
    expect([...palettes].map(node => node.getAttribute("data-ui-preference-value"))).toEqual(["moon", "sand", "jade", "ink"]);
    const jade = host.querySelector<HTMLButtonElement>('[data-ui-preference-value="jade"]')!;
    jade.focus();
    await act(async () => root.render(view("zh-CN")));
    expect(document.activeElement).toBe(jade);
    expect(host.textContent).toContain("松石");
    await act(async () => jade.click());
    expect(dispatch).toHaveBeenCalledExactlyOnceWith({ type: "update-preferences", input: { preferences: { palette: "jade" } } });
  } finally {
    await act(async () => root.unmount()); host.remove(); vi.unstubAllGlobals();
  }
});

it("keeps one product icon vocabulary and original assistant geometry", () => {
  const host = document.createElement("div");
  host.innerHTML = renderToStaticMarkup(<><Assistant/><ModelChip/><Sliders/><UsersRound/></>);
  expect([...host.querySelectorAll("svg")].map(node => node.getAttribute("data-ui-icon-source"))).toEqual(["wanex", "lucide", "lucide", "lucide"]);
});

it("groups every conversation by its actual date instead of making the first two a separate bucket", () => {
  const now = new Date(2026, 10, 13, 12).getTime();
  const rows = [{ updatedAt: now }, { updatedAt: now - 1000 }, { updatedAt: now - 2000 }];
  expect(groupSidebarSessions(rows, now)).toEqual([{ group: "today", rows }]);
});

it("keeps pinned conversations in one independent bucket with stable order", () => {
  const now = new Date(2026, 10, 13, 12).getTime();
  const rows = [{ id: "a", updatedAt: now, pinned: true }, { id: "b", updatedAt: now }, { id: "c", updatedAt: 0, pinned: true }, { id: "d", updatedAt: 0 }];
  expect(groupSidebarSessions(rows, now).map(({ group, rows }) => [group, rows.map(row => row.id)])).toEqual([
    ["pinned", ["a", "c"]], ["today", ["b"]], ["earlier", ["d"]],
  ]);
});

it("persists the explicit motion preference using the normal preference owner", async () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  const host = document.createElement("div"); document.body.append(host);
  const root = createRoot(host), dispatch = vi.fn(async () => true);
  const snapshot = { view: { theme: "system", palette: "moon", density: "comfortable", motion: "full" } } as unknown as Snapshot;
  try {
    await act(async () => root.render(<AppLanguageProvider locale="en"><AppearanceSection snapshot={snapshot} dispatch={dispatch}/></AppLanguageProvider>));
    expect(host.querySelectorAll('[data-ui-preference-value="system"] [data-theme-preview]')).toHaveLength(2);
    await act(async () => host.querySelector<HTMLButtonElement>('[data-ui-preference-value="reduce"]')!.click());
    expect(dispatch).toHaveBeenCalledExactlyOnceWith({ type: "update-preferences", input: { preferences: { motion: "reduce" } } });
  } finally { await act(async () => root.unmount()); host.remove(); vi.unstubAllGlobals(); }
});
