// @vitest-environment happy-dom

import { describe, expect, it } from "vite-plus/test";
import { STYLESHEET } from "../src/generated/stylesheet.js";

describe("Conversation scroll area stylesheet", () => {
  it("ships native-scrollbar suppression externally instead of relying on Radix's CSP-blocked style element", () => {
    const sheet = new CSSStyleSheet();
    sheet.replaceSync(STYLESHEET);
    const rules = Array.from(sheet.cssRules).filter((rule): rule is CSSStyleRule => rule instanceof CSSStyleRule);
    const viewport = rules.find(rule => /^\.[\w-]+$/.test(rule.selectorText) && rule.style.width === "100%" && rule.style.height === "100%" && rule.style.getPropertyValue("scrollbar-width") === "none");
    expect(viewport).toBeDefined();
    const webkit = rules.find(rule => rule.selectorText === `${viewport?.selectorText}::-webkit-scrollbar`);
    expect(webkit?.style.display).toBe("none");
    expect(webkit?.style.width).toBe("0px");
    expect(webkit?.style.height).toBe("0px");
    expect(viewport?.style.overflow).not.toBe("hidden");
    expect(viewport?.style.getPropertyValue("overflow-anchor")).toBe("none");
  });
});
