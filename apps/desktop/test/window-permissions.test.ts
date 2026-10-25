import { describe, expect, it } from "vite-plus/test";
import { allowsDesktopPermission, createWanexDesktopNavigationPolicy } from "../src/window-policy.js";

describe("Desktop clipboard permission", () => {
  const request = {
    permission: "clipboard-sanitized-write", ownedContents: true, mainFrame: true,
    documentUrl: "http://127.0.0.1:12345/", requestingUrl: "http://127.0.0.1:12345/",
  };
  it("allows only writes by the bound main document", () => {
    const policy = createWanexDesktopNavigationPolicy();
    expect(allowsDesktopPermission(policy, request)).toBe(false);
    policy.bindOwnedOrigin(request.documentUrl);
    expect(allowsDesktopPermission(policy, request)).toBe(true);
  });
  it.each([
    { permission: "clipboard-read" }, { permission: "deprecated-sync-clipboard-read" },
    { permission: "media" }, { permission: "unknown" }, { permission: "fileSystem" },
    { ownedContents: false }, { mainFrame: false }, { requestingUrl: undefined },
    { requestingUrl: "https://outside.example/" },
    { requestingUrl: "http://127.0.0.1:12346/" },
    { requestingUrl: "http://user:password@127.0.0.1:12345/" },
    { documentUrl: "https://outside.example/" }, { documentUrl: "about:blank" },
  ])("denies untrusted or non-write requests: %j", (override) => {
    const policy = createWanexDesktopNavigationPolicy();
    policy.bindOwnedOrigin(request.documentUrl);
    expect(allowsDesktopPermission(policy, { ...request, ...override })).toBe(false);
  });
});
