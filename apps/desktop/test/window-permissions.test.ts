import { describe, expect, it } from "vite-plus/test";
import {
  allowsDesktopPermission,
  createWanexDesktopNavigationPolicy,
  resolveWanexDesktopWindowChrome,
  resolveWindowsTitleBarOverlay,
} from "../src/window-policy.js";

describe("Desktop clipboard and audio-only media permission", () => {
  const request = {
    permission: "clipboard-sanitized-write",
    ownedContents: true,
    mainFrame: true,
    documentUrl: "http://127.0.0.1:12345/",
    requestingUrl: "http://127.0.0.1:12345/",
  };

  it("allows only writes by the bound main document", () => {
    const policy = createWanexDesktopNavigationPolicy();
    expect(allowsDesktopPermission(policy, request)).toBe(false);
    policy.bindOwnedOrigin(request.documentUrl);
    expect(allowsDesktopPermission(policy, request)).toBe(true);
  });

  it.each([
    { permission: "clipboard-read" },
    { permission: "deprecated-sync-clipboard-read" },
    { permission: "media" },
    { permission: "unknown" },
    { permission: "fileSystem" },
    { ownedContents: false },
    { mainFrame: false },
    { requestingUrl: undefined },
    { requestingUrl: "https://outside.example/" },
    { requestingUrl: "http://127.0.0.1:12346/" },
    { requestingUrl: "http://user:password@127.0.0.1:12345/" },
    { documentUrl: "https://outside.example/" },
    { documentUrl: "about:blank" },
  ])("denies untrusted or non-write requests: %j", (override) => {
    const policy = createWanexDesktopNavigationPolicy();
    policy.bindOwnedOrigin(request.documentUrl);
    expect(allowsDesktopPermission(policy, { ...request, ...override })).toBe(false);
  });

  it("allows audio-only media strictly for owned bound main frames while denying camera and untrusted origins", () => {
    const policy = createWanexDesktopNavigationPolicy();
    policy.bindOwnedOrigin(request.documentUrl);
    expect(
      allowsDesktopPermission(policy, {
        ...request,
        permission: "media",
        mediaTypes: ["audio"],
      }),
    ).toBe(true);
    expect(
      allowsDesktopPermission(policy, {
        ...request,
        permission: "media",
        mediaTypes: ["video"],
      }),
    ).toBe(false);
    expect(
      allowsDesktopPermission(policy, {
        ...request,
        permission: "media",
        mediaTypes: ["audio", "video"],
      }),
    ).toBe(false);
    expect(
      allowsDesktopPermission(policy, {
        ...request,
        permission: "media",
        mediaTypes: ["audio"],
        mainFrame: false,
      }),
    ).toBe(false);
    expect(
      allowsDesktopPermission(policy, {
        ...request,
        permission: "media",
        mediaTypes: ["audio"],
        requestingUrl: "https://outside.example/",
      }),
    ).toBe(false);
  });

  it("resolves integrated window chrome across macOS and Windows with theme-aware overlay symbols", () => {
    expect(resolveWanexDesktopWindowChrome("darwin", false)).toMatchObject({
      documentChrome: "integrated-macos",
      titleBarStyle: "hiddenInset",
      trafficLightPosition: { x: 20, y: 27 },
    });
    expect(resolveWanexDesktopWindowChrome("win32", true)).toEqual({
      documentChrome: "integrated-windows",
      title: "Wanex",
      titleBarStyle: "hidden",
      titleBarOverlay: resolveWindowsTitleBarOverlay(true),
    });
    expect(resolveWindowsTitleBarOverlay(true).symbolColor).toBe("#f1f1ee");
    expect(resolveWindowsTitleBarOverlay(false).symbolColor).toBe("#18181b");
    expect(resolveWanexDesktopWindowChrome("linux", true)).toEqual({
      documentChrome: "standard",
      title: "Wanex",
    });
  });
});
