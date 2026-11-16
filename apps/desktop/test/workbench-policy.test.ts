import { expect, it } from "vite-plus/test";
import { browserAddress, terminalEnvironment, validBounds, validTabId } from "../src/workbench/policy.js";

it("accepts web navigation while rejecting app protocols, credentials and malformed addresses", () => {
  expect(browserAddress("example.com/docs")).toBe("https://example.com/docs");
  expect(browserAddress("http://127.0.0.1:1234/docs")).toBe("http://127.0.0.1:1234/docs");
  for (const url of ["file:///etc/passwd", "javascript:alert(1)", "data:text/html,hi", "wanex-resource://a", "https://user:secret@example.com", "https://x\n.test", ""]) expect(() => browserAddress(url)).toThrow();
});
it("does not pass provider, proxy or app credentials into a user shell", () => {
  const env = terminalEnvironment({ PATH: "/bin", HOME: "/tmp/home", LANG: "en_US.UTF-8", OPENAI_API_KEY: "secret", WANEX_TOKEN: "secret", HTTP_PROXY: "http://secret", NODE_OPTIONS: "--require bad.js" });
  expect(env).toMatchObject({ PATH: "/bin", HOME: "/tmp/home", TERM: "xterm-256color" });
  expect(Object.values(env)).not.toContain("secret");
  expect(env.NODE_OPTIONS).toBeUndefined();
});
it("bounds identifiers and native surfaces", () => {
  expect(validTabId("tool_12345678")).toBe(true);
  expect(validTabId("../main")).toBe(false);
  expect(validBounds({ x: 10, y: 20, width: 400, height: 600 })).toBe(true);
  expect(validBounds({ x: 0, y: 0, width: 1e9, height: 500 })).toBe(false);
  expect(validBounds({ x: 0, y: NaN, width: 500, height: 500 })).toBe(false);
});
