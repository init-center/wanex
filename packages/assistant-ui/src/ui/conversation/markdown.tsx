import Markdown, { type Components, type ExtraProps } from "react-markdown";
import remarkGfm from "remark-gfm";
import { Suspense, memo, use, useMemo, useRef, useState, type ComponentProps, type ReactNode } from "react";
import { useAppTranslation } from "../../i18n/provider.js";
import { ContentCopyButton } from "./content-copy.js";
import { MarkdownCodeBlock } from "./markdown-code.js";
import { prepareStreaming } from "./markdown-stream.js";
import styles from "./markdown.module.css";

type MathPluginsModule = typeof import("./markdown-math.js");
let cachedMathPlugins: MathPluginsModule | undefined;
let mathPluginsPromise: Promise<MathPluginsModule> | undefined;

function loadMathPlugins(): Promise<MathPluginsModule> {
  if (mathPluginsPromise === undefined) {
    mathPluginsPromise = import("./markdown-math.js").then((mod) => {
      cachedMathPlugins = mod;
      return mod;
    });
  }
  return mathPluginsPromise;
}

type Element = NonNullable<ExtraProps["node"]>;
type Node = Element["children"][number];
type Mention = import("@wanex/assistant/team").TeamMention;

/** Only decorate exact persisted source ranges, never today's member names. */
function prepareMentions(options: { source: string; mentions: readonly Mention[] }) {
  return (tree: { children: Node[] }) => {
    const visit = (parent: { children: Node[] }) => {
      parent.children = parent.children.flatMap((node): Node[] => {
        if (node.type === "element") {
          if (!["code", "pre", "a"].includes(node.tagName)) visit(node);
          return [node];
        }
        const start = node.position?.start.offset;
        const end = node.position?.end.offset;
        if (node.type !== "text" || start === undefined || end === undefined ||
            options.source.slice(start, end) !== node.value) return [node];
        const result: Node[] = [];
        let offset = start;
        for (const mention of options.mentions) {
          if (mention.start < offset || mention.end > end ||
              options.source.slice(mention.start, mention.end) !== `@${mention.displayName}`) continue;
          if (mention.start > offset) result.push({ type: "text", value: options.source.slice(offset, mention.start) });
          result.push({ type: "element", tagName: "span", properties: { className: [styles.mention], dataMentionParticipant: mention.participantId },
            children: [{ type: "text", value: options.source.slice(mention.start, mention.end) }] });
          offset = mention.end;
        }
        if (offset === start) return [node];
        if (offset < end) result.push({ type: "text", value: options.source.slice(offset, end) });
        return result;
      });
    };
    visit(tree);
  };
}

function textOf(node: Node): string {
  return "value" in node ? node.value : "children" in node ? node.children.map(textOf).join("") : "";
}

function isElement(node: Node, tag: string): node is Element {
  return node.type === "element" && node.tagName === tag;
}

/** Decorate only this task's inline label, leaving nested tasks independent. */
function prepareTask(node: Element): void {
  const container = node.children.some(child => isElement(child, "input")) ? node
    : node.children.find(child => isElement(child, "p") && child.children.some(nested => isElement(nested, "input")));
  if (!container || !("children" in container)) return;
  const checkbox = container.children.find(child => isElement(child, "input") && child.properties.type === "checkbox");
  if (!checkbox || !isElement(checkbox, "input")) return;
  node.properties.dataTask = checkbox.properties.checked ? "done" : "pending";
  const label = container.children.filter(child => child !== checkbox && !isElement(child, "ul") && !isElement(child, "ol"));
  container.children = [checkbox, { type: "element", tagName: "span", properties: { className: [styles.taskLabel], dataDone: checkbox.properties.checked ? "true" : "false" }, children: label }, ...container.children.filter(child => isElement(child, "ul") || isElement(child, "ol"))];
}

function headingSlug(text: string): string {
  return text.normalize("NFKD")
    .replace(/\p{Mark}+/gu, "")
    .toLocaleLowerCase()
    .trim()
    .replace(/[^\p{Letter}\p{Number}]+/gu, "-")
    .replace(/^-+|-+$/gu, "") || "section";
}

// Stable positional identities keep local controls mounted while the last block streams.
function prepareBlocks() {
  return (tree: { children: Node[] }) => {
    let index = 0;
    const seenHeadings = new Map<string, number>();
    const visit = (node: Node | typeof tree) => {
      if ("tagName" in node && node.tagName === "li") prepareTask(node);
      if ("tagName" in node && node.tagName === "pre") node.properties.dataCodeIndex = index++;
      if ("tagName" in node && /^h[1-6]$/u.test(node.tagName)) {
        const base = headingSlug(textOf(node));
        const occurrence = (seenHeadings.get(base) ?? 0) + 1;
        seenHeadings.set(base, occurrence);
        node.properties = {
          ...(node.properties ?? {}),
          id: occurrence === 1 ? base : `${base}-${occurrence}`,
        };
      }
      if ("tagName" in node && node.tagName === "code" && textOf(node).length > 8192) {
        const names = node.properties.className;
        if (Array.isArray(names)) node.properties.className = names.filter(name => name !== "language-math" && name !== "math-inline" && name !== "math-display");
      }
      if ("children" in node) for (const child of node.children) visit(child);
    };
    visit(tree);
  };
}

function Code({ node }: ComponentProps<"pre"> & ExtraProps): ReactNode {
  const code = node?.children.find((child): child is Element => child.type === "element" && child.tagName === "code");
  const language = Array.isArray(code?.properties.className)
    ? code.properties.className.find(name => typeof name === "string" && name.startsWith("language-"))?.toString().slice(9) ?? ""
    : "";
  return <MarkdownCodeBlock source={code === undefined ? "" : textOf(code)} language={language} index={String(node?.properties.dataCodeIndex ?? 0)} />;
}

function Table({ children, node: _node, ...props }: ComponentProps<"table"> & ExtraProps): ReactNode {
  const { t } = useAppTranslation("markdown");
  const table = useRef<HTMLTableElement>(null);
  return <div className={styles.table}>
    <div className={styles.toolbar}><span>{t("table")}</span><ContentCopyButton kind="code" label={t("copyTable")} qaValue="table" getText={() =>
      Array.from(table.current?.rows ?? []).map(row => Array.from(row.cells).map(cell => cell.innerText ?? cell.textContent ?? "").join("\t")).join("\n")
    } /></div>
    <div className={styles.tableScroll} tabIndex={0} role="region" aria-label={t("table")}><table ref={table} {...props}>{children}</table></div>
  </div>;
}

function Image({ alt }: ComponentProps<"img">): ReactNode {
  const { t } = useAppTranslation("markdown");
  // Transcript Markdown cannot bypass the authorized resource-delivery path.
  return <span className={styles.imageAlt}>{t("image", { alt: alt ?? "" })}</span>;
}

const components: Components = { pre: Code, table: Table, img: Image };
const baseRemarkPlugins: NonNullable<ComponentProps<typeof Markdown>["remarkPlugins"]> = [remarkGfm];
const baseRehypePlugins: NonNullable<ComponentProps<typeof Markdown>["rehypePlugins"]> = [prepareBlocks];

function MathMarkdown({
  content,
  rehypePlugins,
}: {
  readonly content: string;
  readonly rehypePlugins: NonNullable<ComponentProps<typeof Markdown>["rehypePlugins"]>;
}): ReactNode {
  const math = cachedMathPlugins ?? use(loadMathPlugins());
  const remarkPlugins = useMemo(
    () => [remarkGfm, math.mathRemarkPlugin],
    [math],
  );
  const fullRehypePlugins = useMemo(
    () => [prepareBlocks, math.mathRehypePlugin, ...rehypePlugins.slice(1)],
    [math, rehypePlugins],
  );
  return (
    <Markdown remarkPlugins={remarkPlugins} rehypePlugins={fullRehypePlugins} components={components} skipHtml>
      {content}
    </Markdown>
  );
}

export const ConversationRichText = memo(function ConversationRichText({ source, mentions, compact = false, streaming = false, caret = true, partial = false }: { readonly source: string; readonly mentions?: readonly Mention[]; readonly compact?: boolean; readonly streaming?: boolean; readonly caret?: boolean; readonly partial?: boolean }): ReactNode {
  // Retain the wrappers after completion so the reader's selection and local
  // controls are not replaced merely to remove presentation-only motion.
  const [decorated, setDecorated] = useState(streaming);
  if (streaming && !decorated) setDecorated(true);
  const mentionSource = mentions?.length ? source : undefined;
  const plugins = useMemo<NonNullable<ComponentProps<typeof Markdown>["rehypePlugins"]>>(() => {
    const result = [...baseRehypePlugins];
    if (mentionSource !== undefined && mentions) result.push([prepareMentions, { source: mentionSource, mentions }]);
    if (decorated) result.push([prepareStreaming, { active: streaming && caret }]);
    return result;
  }, [decorated, streaming, caret, mentionSource, mentions]);
  const content = mentions ? source : visiblePlanMarkdown(source);
  const hasMath = content.includes("$");
  const plainMarkdown = (
    <Markdown remarkPlugins={baseRemarkPlugins} rehypePlugins={plugins} components={components} skipHtml>
      {content}
    </Markdown>
  );
  return <div data-ui-rich-text data-ui-streaming={streaming || undefined} data-ui-partial={partial || undefined} className={compact ? `${styles.markdown} ${styles.compact}` : styles.markdown}>
    {hasMath ? (
      <Suspense fallback={plainMarkdown}>
        <MathMarkdown content={content} rehypePlugins={plugins} />
      </Suspense>
    ) : (
      plainMarkdown
    )}
  </div>;
});

// Protocol delimiters are standalone lines; code examples remain literal Markdown.
function visiblePlanMarkdown(source: string): string {
  let fence: string | undefined;
  return source.split("\n").filter(line => {
    const marker = line.match(/^ {0,3}(`{3,}|~{3,})/);
    if (!fence && marker) fence = marker[1];
    else if (fence && new RegExp(`^${fence[0]}{${fence.length},}\\s*$`).test(line.trim())) fence = undefined;
    return fence || !/^<\/?proposed_plan>$/.test(line.trim());
  }).join("\n");
}
