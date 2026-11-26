import { describe, expect, it } from "vite-plus/test";
import {
  MCP_APP_MEDIA_TYPE,
  MCP_APP_STRICT_CSP,
  buildMcpAppSrcDoc,
  formatMcpAppTextFallback,
  formatMcpAppToolCallMessage,
  isMcpAppMediaType,
  isValidMcpAppUri,
  parseMcpAppCardDocument,
} from "../src/ui-cards/mcp-app.js";

describe("MCP Apps card envelope, CSP injection, and fallback", () => {
  it("parses valid MCP App bundles and injects strict CSP + Lunar theme tokens", () => {
    const raw = JSON.stringify({
      protocol: "mcp-app",
      version: "1.0",
      serverId: "srv_analytics",
      toolName: "query_metrics",
      title: "Metrics Dashboard",
      resourceUri: "ui://analytics/dashboard",
      html: "<!doctype html><html><head><title>Demo</title></head><body><h1>Hi</h1></body></html>",
      toolInput: { window: "24h" },
      toolResult: { content: [{ type: "text", text: "ok" }] },
    });

    expect(isMcpAppMediaType(MCP_APP_MEDIA_TYPE)).toBe(true);
    expect(isValidMcpAppUri("ui://analytics/dashboard")).toBe(true);
    expect(isValidMcpAppUri("https://evil.example/app")).toBe(false);

    const doc = parseMcpAppCardDocument(raw);
    expect(doc.title).toBe("Metrics Dashboard");
    expect(doc.resourceUri).toBe("ui://analytics/dashboard");

    const srcDoc = buildMcpAppSrcDoc(doc.html, {
      theme: "dark",
      bg: "#18191b",
      surface: "#232528",
      text: "#f2f2f2",
      textMuted: "#a6a9b2",
      accent: "#7f98ff",
      line: "#333538",
    });
    expect(srcDoc).toContain(MCP_APP_STRICT_CSP);
    expect(srcDoc).toContain("--wanex-bg:#18191b");
    expect(srcDoc).toContain("<h1>Hi</h1>");

    const fallback = formatMcpAppTextFallback(doc);
    expect(fallback).toContain("Metrics Dashboard");
    expect(fallback).toContain("ui://analytics/dashboard");

    const callMsg = formatMcpAppToolCallMessage({
      appTitle: doc.title,
      serverId: doc.serverId,
      toolName: "refresh_metrics",
      arguments: { range: "7d" },
    });
    expect(callMsg).toContain("[MCP App Tool Request: Metrics Dashboard → refresh_metrics]");
    expect(callMsg).toContain('"range":"7d"');
  });

  it("rejects non-ui:// URIs and oversized HTML payloads", () => {
    expect(() =>
      parseMcpAppCardDocument(
        JSON.stringify({
          protocol: "mcp-app",
          version: "1.0",
          serverId: "srv",
          toolName: "tool",
          title: "Bad",
          resourceUri: "https://example.com/bad.html",
          html: "<div>x</div>",
          toolInput: {},
          toolResult: null,
        }),
      ),
    ).toThrow(/ui:\/\//);

    expect(() =>
      parseMcpAppCardDocument(
        JSON.stringify({
          protocol: "mcp-app",
          version: "1.0",
          serverId: "srv",
          toolName: "tool",
          title: "Huge",
          resourceUri: "ui://app/huge",
          html: "a".repeat(230 * 1024),
          toolInput: {},
          toolResult: null,
        }),
      ),
    ).toThrow(/exceeds/i);
  });
});
