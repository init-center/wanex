import type { ExtraProps } from "react-markdown";
import styles from "./markdown.module.css";

type Element = NonNullable<ExtraProps["node"]>;
type Node = Element["children"][number];
const graphemes = new Intl.Segmenter(undefined, { granularity: "grapheme" });
const opaque = new Set(["pre", "code", "math", "svg"]);
const blocks = new Set(["p", "li", "blockquote", "h1", "h2", "h3", "h4", "h5", "h6"]);

/** Decorate the safe AST, never raw Markdown. Stable, bounded cohorts avoid a
 * DOM node per token, artificial typing delays and re-fading the whole answer.
 * Inline code, formulas and code-block controls retain their original nodes. */
export function prepareStreaming({ active }: { readonly active: boolean }) {
  return (tree: { children: Node[] }) => {
    const excluded = (node: Element) => opaque.has(node.tagName) ||
      (Array.isArray(node.properties.className) && node.properties.className.includes("katex"));
    const visit = (parent: Element | typeof tree) => {
      parent.children = parent.children.flatMap((node): Node[] => {
        if (node.type === "text" && node.value.trim() !== "") {
          const chunks: string[] = [];
          let chunk = "", size = 0;
          for (const { segment } of graphemes.segment(node.value)) {
            if (size === 32) { chunks.push(chunk); chunk = ""; size = 0; }
            chunk += segment; size++;
          }
          if (chunk) chunks.push(chunk);
          return chunks.map(value => ({ type: "element", tagName: "span", properties: { className: [styles.streamChunk], dataUiStreamChunk: true }, children: [{ type: "text", value }] }));
        }
        if (node.type === "element" && !excluded(node)) visit(node);
        return [node];
      });
    };
    // Locate the actual final inline block before decorating; a trailing code
    // block or formula has its own presentation and must not get a false caret.
    const tail = (node: Element | typeof tree, block?: Element): Element | undefined => {
      if ("tagName" in node) {
        if (excluded(node)) return;
        if (blocks.has(node.tagName)) block = node;
      }
      const last = [...node.children].reverse().find(child => child.type !== "text" || child.value.trim() !== "");
      return last?.type === "element" ? tail(last, block) : last?.type === "text" ? block : undefined;
    };
    const caret = active ? tail(tree) : undefined;
    visit(tree);
    caret?.children.push({ type: "element", tagName: "span", properties: { className: [styles.streamCaret], dataUiStreamCaret: true, ariaHidden: "true" }, children: [] });
  };
}
