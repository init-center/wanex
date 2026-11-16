import { isDiagramTheme, type DiagramTheme } from "./diagram-theme.js";

// Mermaid owns a global configuration and rendering queue; never initialize concurrently.
let queue: Promise<unknown> = Promise.resolve();
let sequence = 0;
function renderDiagram(source: string, theme: DiagramTheme, container: HTMLDivElement): Promise<string> {
  const result = queue.then(async () => {
    const { default: mermaid } = await import("mermaid");
    mermaid.initialize({ startOnLoad: false, securityLevel: "strict", htmlLabels: false,
      suppressErrorRendering: true, maxTextSize: 20_000, maxEdges: 200, layout: "dagre",
      theme: "base", look: "classic", fontFamily: theme.font, fontSize: theme.fontSize,
      themeVariables: { darkMode: theme.dark, primaryColor: theme.node, primaryTextColor: theme.text,
        primaryBorderColor: theme.node, secondaryColor: theme.highlight, secondaryTextColor: theme.text,
        tertiaryColor: theme.node, tertiaryTextColor: theme.text, lineColor: theme.edge, textColor: theme.text,
        fontFamily: theme.font, fontSize: `${theme.fontSize}px`, },
      themeCSS: `.node rect, .node polygon, .node circle, .node path { filter: none; stroke: none; }
        .node rect { rx: ${theme.radius}px; ry: auto; }
        .edgePaths path { stroke-width: 1.5px; }`,
      flowchart: { htmlLabels: false, padding: 15, minNodeWidth: 40, wrappingWidth: 120, nodeSpacing: 40, rankSpacing: 40 },
      // Mermaid 12.2's shared flowchart renderer reads these label metrics from agentflow.
      agentflow: { minNodeWidth: 40, wrappingWidth: 120 },
      secure: ["securityLevel", "startOnLoad", "maxTextSize", "maxEdges", "htmlLabels", "theme", "look", "themeVariables", "themeCSS", "fontFamily", "fontSize", "flowchart", "agentflow", "layout"],
    });
    try { return (await mermaid.render(`wanex-diagram-${++sequence}`, source, container)).svg; }
    finally { container.replaceChildren(); }
  });
  queue = result.catch(() => undefined);
  return result;
}

// This static module runs only in an opaque, network-disabled rendering sandbox.
if (window.parent !== window) {
  let received = false;
  window.addEventListener("message", event => {
    if (received || event.source !== window.parent) return;
    const message = event.data;
    if (message?.kind !== "wanex.diagram.render" || typeof message.id !== "string" ||
      typeof message.source !== "string" || message.source.length > 20_000 || !isDiagramTheme(message.theme)) return;
    received = true;
    const container = document.createElement("div");
    document.body.append(container);
    void renderDiagram(message.source, message.theme, container).then(svg => {
      window.parent.postMessage({ kind: "wanex.diagram.result", id: message.id, svg }, "*");
    }).catch(() => {
      window.parent.postMessage({ kind: "wanex.diagram.result", id: message.id }, "*");
    });
  });
  window.parent.postMessage({ kind: "wanex.diagram.ready" }, "*");
}
