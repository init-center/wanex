import { describe, expect, it } from "vite-plus/test";
import {
  HTML_ARTIFACT_MAX_BYTES,
  HTML_ARTIFACT_STRICT_CSP,
  buildHtmlArtifactSrcDoc,
  formatHtmlArtifactActionSubmission,
  formatHtmlArtifactTextFallback,
  isHtmlArtifactResource,
  validateHtmlArtifactInput,
} from "../src/ui-cards/html-artifact.js";

describe("HTML Artifact controlled escape hatch", () => {
  it("distinguishes artifact HTML cards from document HTML file deliveries", () => {
    expect(isHtmlArtifactResource({ kind: "artifact", mediaType: "text/html" })).toBe(true);
    expect(isHtmlArtifactResource({ kind: "artifact", mediaType: "text/html; charset=utf-8" })).toBe(true);
    expect(isHtmlArtifactResource({ kind: "document", mediaType: "text/html" })).toBe(false);
    expect(isHtmlArtifactResource({ kind: "artifact", mediaType: "application/vnd.a2ui+json" })).toBe(false);
  });

  it("validates bounds, injects zero-network CSP + Lunar vars + frozen wanexCard bridge", () => {
    const valid = validateHtmlArtifactInput({
      title: "Pendulum Lab",
      subtitle: "Interactive physics",
      html: "<!doctype html><html><head><title>Lab</title></head><body><canvas id='c'></canvas></body></html>",
    });
    expect(valid.title).toBe("Pendulum Lab");

    const srcDoc = buildHtmlArtifactSrcDoc(valid.html, {
      theme: "light",
      bg: "#ffffff",
      surface: "#f3f3f0",
      text: "#141414",
      textMuted: "#555860",
      accent: "#2f5bff",
      line: "#d5d6d3",
    });
    expect(srcDoc).toContain(HTML_ARTIFACT_STRICT_CSP);
    expect(srcDoc).toContain("--bg:#ffffff");
    expect(srcDoc).toContain("--c-1:#3d6b9e");
    expect(srcDoc).toContain("--c-5:#b5504a");
    expect(srcDoc).toContain("box-sizing:border-box");
    expect(srcDoc).toContain("::-webkit-scrollbar-thumb");
    expect(srcDoc).toContain("--wanex-sb-thumb");
    expect(srcDoc).toContain("margin:12px 0;");
    expect(srcDoc).toContain('data-scrolling="true"');
    expect(srcDoc).toContain('data-wanex-fit="true"');
    expect(srcDoc).toContain("wanex.sandbox.scroll");
    expect(srcDoc).toContain('Object.defineProperty(window,"wanexCard"');
    expect(srcDoc).toContain("wanex.card.emit");
    expect(srcDoc).toContain("wanex.card.hover");
    expect(srcDoc).toContain('addEventListener("mouseout"');
    expect(srcDoc).toContain('addEventListener("mouseleave"');
    expect(srcDoc).not.toContain("tools/call");

    const darkSrcDoc = buildHtmlArtifactSrcDoc(
      valid.html,
      {
        theme: "dark",
        bg: "#151619",
        surface: "#1f2228",
        text: "#eef1f4",
        textMuted: "#9aa2ad",
        accent: "#5b8aff",
        line: "#2f343d",
      },
      { length: 1.5, note: "</script><img onerror=alert(1)>" },
    );
    expect(darkSrcDoc).toContain("--c-1:#6b95d6");
    expect(darkSrcDoc).toContain("--c-4:#9c7cc4");
    expect(darkSrcDoc).toContain("wanex.sandbox.theme");
    expect(darkSrcDoc).toContain("wanex.sandbox.visibility");
    expect(darkSrcDoc).toContain("wanex.card.state");
    expect(darkSrcDoc).toContain('"length":1.5');
    expect(darkSrcDoc).toContain("\\u003c/script\\u003e");
    expect(darkSrcDoc).not.toContain('"</script>');

    const msg = formatHtmlArtifactActionSubmission({
      title: "Pendulum Lab",
      action: "save_params",
      payload: { gravity: 9.81 },
    });
    expect(msg).toContain("[HTML Card Action: Pendulum Lab · save_params]");
    expect(msg).toContain('"gravity":9.81');

    expect(formatHtmlArtifactTextFallback("Pendulum Lab", "<div><h1>Demo</h1><script>x()</script></div>")).toBe(
      "Pendulum Lab\nDemo",
    );
  });

  it("rejects empty or oversized HTML payloads", () => {
    expect(() => validateHtmlArtifactInput({ title: "Empty", html: "   " })).toThrow(/non-empty/);
    expect(() =>
      validateHtmlArtifactInput({
        title: "Too Big",
        html: "x".repeat(HTML_ARTIFACT_MAX_BYTES + 1),
      }),
    ).toThrow(/exceeds/i);
  });
});
