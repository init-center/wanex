// @vitest-environment happy-dom
import { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, expect, it, vi } from "vite-plus/test";
import { ThemeIcon } from "../src/ui/navigation/theme-icon.js";

let dispose: (() => Promise<void>) | undefined;
afterEach(async () => { await dispose?.(); dispose = undefined; vi.restoreAllMocks(); vi.unstubAllGlobals(); });
async function fixture() {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  const color = Object.assign(new EventTarget(), { matches: false });
  const reduced = Object.assign(new EventTarget(), { matches: true });
  vi.stubGlobal("matchMedia", (query: string) => query.includes("color-scheme") ? color : reduced);
  const host = document.createElement("div"); host.dataset.motion = "full"; document.body.append(host);
  const root = createRoot(host);
  const render = async (theme: "light" | "dark" | "system") => act(async () => root.render(<><ThemeIcon theme={theme} /><ThemeIcon theme={theme} inactive /></>));
  dispose = async () => { await act(async () => root.unmount()); host.remove(); };
  return { host, render, color, reduced };
}
it("retains a single SVG through theme changes with independent masks for mounted sidebars", async () => {
  const { host, render } = await fixture(); await render("light");
  const icons = [...host.querySelectorAll("svg")], masks = [...host.querySelectorAll("mask")].map(node => node.id);
  expect(new Set(masks).size).toBe(6);
  expect(icons[0]!.querySelector("[data-theme-body]")!.getAttribute("r")).toBe("6");
  await render("dark");
  expect([...host.querySelectorAll("svg")]).toEqual(icons);
  for (const icon of icons) {
    expect(icon.querySelector("[data-theme-body]")!.getAttribute("r")).toBe("9.5");
    expect(icon.querySelector("[data-theme-cutout]")!.getAttribute("cy")).toBe("4");
    expect([...icon.querySelectorAll<SVGElement>("[data-theme-ray]")].every(ray => ray.style.transform === "scale(0)")).toBe(true);
  }
  await render("light"); expect(icons[0]!.querySelector("[data-theme-body]")!.getAttribute("r")).toBe("6");
});
it("follows system appearance without saving preferences and removes its media listeners", async () => {
  const { host, render, color } = await fixture(); const remove = vi.spyOn(color, "removeEventListener");
  await render("system"); color.matches = true; color.dispatchEvent(new Event("change"));
  expect(host.querySelector("svg")!.getAttribute("data-theme-state")).toBe("dark");
  await render("light"); color.dispatchEvent(new Event("change"));
  expect(host.querySelector("svg")!.getAttribute("data-theme-state")).toBe("light");
  await dispose?.(); dispose = undefined; expect(remove).toHaveBeenCalledTimes(4);
});
