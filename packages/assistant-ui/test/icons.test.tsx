// @vitest-environment happy-dom
import { act, createRef } from "react";
import { createRoot } from "react-dom/client";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vite-plus/test";
import { Assistant, Atom, Plus, UserRound, UsersRound } from "../src/ui/icons/index.js";

beforeEach(() => vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true));
afterEach(() => vi.unstubAllGlobals());

describe("product icons", () => {
  it.each([Assistant, Atom, Plus])("keeps decorative icons silent and named icons discoverable", Icon => {
    const container = document.createElement("div");
    container.innerHTML = renderToStaticMarkup(<><Icon /><Icon role="img" aria-label="Meaningful symbol" /><Icon aria-hidden={false} /></>);
    const [decorative, named, explicit] = container.querySelectorAll("svg");
    expect(decorative!.getAttribute("aria-hidden")).toBe("true");
    expect(decorative!.getAttribute("focusable")).toBe("false");
    expect(named!.getAttribute("aria-hidden")).not.toBe("true");
    expect(named!.getAttribute("aria-label")).toBe("Meaningful symbol");
    expect(named!.getAttribute("role")).toBe("img");
    expect(explicit!.getAttribute("aria-hidden")).toBe("false");
  });

  it("forwards SVG refs, sizing and control styles across both icon sources", async () => {
    const container = document.createElement("div"), root = createRoot(container);
    const rounded = createRef<SVGSVGElement>(), atom = createRef<SVGSVGElement>();
    await act(async () => root.render(<>
      <Plus ref={rounded} size={16} strokeWidth={2} className="control" data-purpose="add" />
      <Atom ref={atom} size={18} className="model" />
    </>));
    expect(rounded.current).toBe(container.querySelector("svg"));
    expect(rounded.current?.getAttribute("width")).toBe("16");
    expect(rounded.current?.getAttribute("height")).toBe("16");
    expect(rounded.current?.getAttribute("class")).toBe("control");
    expect(rounded.current?.getAttribute("data-purpose")).toBe("add");
    expect(rounded.current?.querySelector("path")?.getAttribute("stroke-width")).toBe("2");
    expect(atom.current?.getAttribute("width")).toBe("18");
    expect(atom.current?.getAttribute("stroke-width")).toBe("1.75");
    expect(atom.current?.classList.contains("model")).toBe(true);
    await act(async () => root.unmount());
    expect(rounded.current).toBeNull();
    expect(atom.current).toBeNull();
  });

  it("uses distinct assistant, human and group shapes while retaining Lucide Atom", () => {
    const container = document.createElement("div");
    container.innerHTML = renderToStaticMarkup(<><Assistant /><UserRound /><UsersRound /><Atom /></>);
    const icons = [...container.querySelectorAll("svg")];
    expect(icons.map(icon => icon.getAttribute("data-ui-icon"))).toEqual(["Assistant", "UserRound", "UsersRound", "Atom"]);
    expect(icons.map(icon => icon.getAttribute("data-ui-icon-source"))).toEqual(["wanex", "hugeicons", "hugeicons", "lucide"]);
    expect(new Set(icons.slice(0, 3).map(icon => icon.innerHTML)).size).toBe(3);
    expect(icons[3]!.classList.contains("lucide-atom")).toBe(true);
  });
});
