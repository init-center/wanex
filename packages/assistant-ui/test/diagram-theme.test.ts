import { expect, it } from "vite-plus/test";
import { isDiagramTheme } from "../src/client/diagram-theme.js";

it("admits only bounded presentation values at the opaque diagram boundary", () => {
  const theme = { dark: false, node: "#f3f3f0", text: "#17181b", edge: "#696c74", highlight: "#e9eeff",
    font: '-apple-system, BlinkMacSystemFont, "SF Pro Text", sans-serif', fontSize: 12, radius: 14 };
  expect(isDiagramTheme(theme)).toBe(true);
  for (const malicious of [
    { node: "url(https://external.invalid/private)" }, { text: "red; background: url(https://external.invalid)" },
    { font: 'sans-serif; } @import "https://external.invalid";' }, { font: "a".repeat(257) },
    { fontSize: Infinity }, { fontSize: 0 }, { radius: NaN }, { radius: 1000 }, { dark: "false" },
  ]) expect(isDiagramTheme({ ...theme, ...malicious })).toBe(false);
  expect(isDiagramTheme(null)).toBe(false);
});
