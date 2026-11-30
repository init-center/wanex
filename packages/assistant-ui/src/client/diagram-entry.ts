import { render } from "pele";
import { isDiagramTheme, type DiagramTheme } from "./diagram-theme.js";

const MAX_DIAGRAM_SOURCE_BYTES = 20_000;
const MAX_DIAGRAM_SVG_BYTES = 2_000_000;
const MAX_DIAGRAM_EDGES = 200;

function themeStyleBlock(theme: DiagramTheme): string {
  const bg = theme.canvas ?? theme.node;
  const fgOnDark = theme.dark ? theme.text : bg;
  const fgOnLight = theme.dark ? bg : theme.text;
  return `<style>:root{` +
    `--pele-bg:${bg};` +
    `--pele-fg:${theme.text};` +
    `--pele-muted:${theme.edge};` +
    `--pele-line:${theme.edge};` +
    `--pele-surface:${theme.node};` +
    `--pele-surface-alt:${theme.highlight};` +
    `--pele-border:${theme.edge};` +
    `--pele-accent:${theme.highlight};` +
    `--pele-fg-on-dark:${fgOnDark};` +
    `--pele-fg-on-light:${fgOnLight};` +
    `--pele-font:${theme.font};` +
    `--pele-radius:${theme.radius}px;` +
    `}` +
    `.pele-flowchart .pele-node rect,.pele-flowchart .pele-node polygon,.pele-flowchart .pele-node circle,.pele-flowchart .pele-node path{filter:none;stroke:none;}` +
    `.pele-flowchart .pele-node rect{rx:${theme.radius}px;ry:auto;}` +
    `.pele-edges path:not(.pele-marker){stroke-width:1.5px;}` +
    `</style>`;
}

export function renderDiagram(source: string, theme: DiagramTheme): string {
  if (!isDiagramTheme(theme) || source.length > MAX_DIAGRAM_SOURCE_BYTES) {
    throw new Error("Invalid diagram render request");
  }
  const { svg } = render(source, {
    fontFamily: theme.font,
    fontSize: theme.fontSize,
    limit: MAX_DIAGRAM_SOURCE_BYTES,
    outputLimit: MAX_DIAGRAM_SVG_BYTES,
    maxEdges: MAX_DIAGRAM_EDGES,
    links: false,
    images: false,
  });
  const openEnd = svg.indexOf(">");
  if (!svg.startsWith("<svg") || openEnd === -1) {
    throw new Error("Diagram renderer returned invalid SVG");
  }
  const themed = `${svg.slice(0, openEnd + 1)}${themeStyleBlock(theme)}${svg.slice(openEnd + 1)}`;
  if (themed.length > MAX_DIAGRAM_SVG_BYTES) {
    throw new Error("Diagram SVG exceeded output limit");
  }
  return themed;
}

// This static module runs only in an opaque, network-disabled rendering sandbox.
if (typeof window !== "undefined" && window.parent !== window) {
  let received = false;
  window.addEventListener("message", event => {
    if (received || event.source !== window.parent) return;
    const message = event.data;
    if (message?.kind !== "wanex.diagram.render" || typeof message.id !== "string" ||
      typeof message.source !== "string" || message.source.length > MAX_DIAGRAM_SOURCE_BYTES || !isDiagramTheme(message.theme)) return;
    received = true;
    try {
      const svg = renderDiagram(message.source, message.theme);
      window.parent.postMessage({ kind: "wanex.diagram.result", id: message.id, svg }, "*");
    } catch {
      window.parent.postMessage({ kind: "wanex.diagram.result", id: message.id }, "*");
    }
  });
  window.parent.postMessage({ kind: "wanex.diagram.ready" }, "*");
}
