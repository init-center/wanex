// Mermaid owns a global configuration and rendering queue; never initialize concurrently.
let queue: Promise<unknown> = Promise.resolve();
let sequence = 0;
function renderDiagram(source: string, dark: boolean, container: HTMLDivElement): Promise<string> {
  const result = queue.then(async () => {
    const { default: mermaid } = await import("mermaid");
    mermaid.initialize({ startOnLoad: false, securityLevel: "strict", htmlLabels: false,
      suppressErrorRendering: true, maxTextSize: 20_000, maxEdges: 200, layout: "dagre",
      theme: dark ? "dark" : "neutral", fontFamily: "system-ui, sans-serif",
      flowchart: { htmlLabels: false },
      secure: ["securityLevel", "startOnLoad", "maxTextSize", "maxEdges", "htmlLabels", "theme", "flowchart", "layout"],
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
      typeof message.source !== "string" || message.source.length > 20_000 || typeof message.dark !== "boolean") return;
    received = true;
    const container = document.createElement("div");
    document.body.append(container);
    void renderDiagram(message.source, message.dark, container).then(svg => {
      window.parent.postMessage({ kind: "wanex.diagram.result", id: message.id, svg }, "*");
    }).catch(() => {
      window.parent.postMessage({ kind: "wanex.diagram.result", id: message.id }, "*");
    });
  });
  window.parent.postMessage({ kind: "wanex.diagram.ready" }, "*");
}
