import type { DefaultTreeAdapterTypes as Html } from "parse5";
import { PublicQueryError } from "./http.js";

const OMIT = new Set(["script", "style", "noscript", "template", "svg", "nav", "aside", "footer", "header", "form"]);
const BLOCK = new Set(["p", "div", "br", "article", "main", "section", "h1", "h2", "h3", "h4", "h5", "h6", "li", "tr", "td", "pre", "blockquote"]);
const MAX_TEXT = 14000;

function elements(root: Html.Node): Html.Element[] {
  const found: Html.Element[] = [];
  const stack = [root];
  while (stack.length) {
    const node = stack.pop()!;
    if ("tagName" in node) found.push(node);
    if ("childNodes" in node) {
      for (let i = node.childNodes.length - 1; i >= 0; i--) stack.push(node.childNodes[i]!);
    }
  }
  return found;
}

function prose(root: Html.Node): string {
  const parts: string[] = [];
  const stack: (Html.Node | "\n")[] = [root];
  while (stack.length) {
    const node = stack.pop()!;
    if (node === "\n") {
      parts.push(node);
      continue;
    }
    if ("value" in node) parts.push(node.value);
    if (!("childNodes" in node)) continue;
    if ("tagName" in node) {
      if (OMIT.has(node.tagName) || node.attrs.some(attribute =>
        attribute.name === "hidden" || (attribute.name === "aria-hidden" && attribute.value === "true")
      )) continue;
      if (BLOCK.has(node.tagName)) {
        parts.push("\n");
        stack.push("\n");
      }
    }
    for (let i = node.childNodes.length - 1; i >= 0; i--) stack.push(node.childNodes[i]!);
  }
  return parts.join("").replace(/[^\S\n]+/gu, " ").replace(/\n[\s\n]*\n/gu, "\n\n").trim();
}

export async function extractPublicContent(type: string, body: string) {
  const mime = type.split(";", 1)[0]!.trim().toLowerCase();
  let text = body.trim();
  let title: string | undefined;
  if (mime === "text/html" || mime === "application/xhtml+xml") {
    const { parse } = await import("parse5");
    const doc = parse(body);
    const nodes = elements(doc);
    const heading = nodes.find(node => node.tagName === "title");
    title = heading === undefined ? undefined : prose(heading).slice(0, 200) || undefined;
    text = prose(nodes.find(node => node.tagName === "main") ??
      nodes.find(node => node.tagName === "article") ??
      nodes.find(node => node.tagName === "body") ?? doc);
  } else if (mime === "application/json" || (mime.startsWith("application/") && mime.endsWith("+json"))) {
    try {
      JSON.parse(text);
    } catch {
      throw new PublicQueryError("invalid_response");
    }
  } else if (mime !== "text/plain") {
    throw new PublicQueryError("unsupported_content");
  }
  if (!text) throw new PublicQueryError("invalid_response");
  let end = MAX_TEXT;
  if (/[\uD800-\uDBFF]/u.test(text[end - 1] ?? "")) end--;
  return { ...(title ? { title } : {}), mime, text: text.slice(0, end), truncated: text.length > end };
}
