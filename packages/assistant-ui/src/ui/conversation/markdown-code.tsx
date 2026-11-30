import { ChevronsDown, ChevronsUp, Download, WrapText } from "../icons/index.js";
import { Suspense, use, useEffect, useMemo, useState, type ReactNode } from "react";
import { downloadCodeBlock } from "./export-markdown.js";
import { useAppTranslation } from "../../i18n/provider.js";
import { ContentCopyButton } from "./content-copy.js";
import { MarkdownDiagram } from "./markdown-diagram.js";
import styles from "./markdown.module.css";

type HighlightEngineModule = typeof import("./highlight-engine.js");

let cachedHighlightEngine: HighlightEngineModule | undefined;
let highlightEnginePromise: Promise<HighlightEngineModule> | undefined;

export function loadHighlightEngine(): Promise<HighlightEngineModule> {
  if (highlightEnginePromise === undefined) {
    highlightEnginePromise = import("./highlight-engine.js").then((mod) => {
      cachedHighlightEngine = mod;
      return mod;
    });
  }
  return highlightEnginePromise;
}

export function useHighlightEngine(needed: boolean): HighlightEngineModule | undefined {
  const [engine, setEngine] = useState<HighlightEngineModule | undefined>(cachedHighlightEngine);
  useEffect(() => {
    if (!needed || engine !== undefined) return;
    let active = true;
    void loadHighlightEngine().then((mod) => {
      if (active) setEngine(mod);
    });
    return () => { active = false; };
  }, [needed, engine]);
  return engine;
}

const MAX_HIGHLIGHT_LINE_LENGTH = 4_000;

const SUPPORTED_LANGUAGES = new Set([
  "javascript", "js", "jsx", "mjs", "cjs",
  "typescript", "ts", "tsx", "mts", "cts",
  "python", "py",
  "json",
  "bash", "sh", "zsh",
  "shell",
  "css", "scss",
  "xml", "html", "svg",
  "sql",
  "rust", "rs",
  "go",
  "java",
  "c", "cpp", "csharp", "cs",
  "yaml", "yml",
  "ini", "toml",
  "markdown", "md",
  "diff",
  "swift", "kotlin",
  "ruby", "rb",
  "php",
  "dockerfile", "docker",
  "graphql",
  "makefile",
  "plaintext", "text", "txt",
]);

function isSupportedLanguage(language: string): boolean {
  return language.length > 0 && SUPPORTED_LANGUAGES.has(language.toLowerCase());
}

const FILENAME_LANGUAGES: Readonly<Record<string, string>> = {
  dockerfile: "dockerfile",
  makefile: "makefile",
  gnumakefile: "makefile",
};

const EXTENSION_LANGUAGES: Readonly<Record<string, string>> = {
  js: "javascript", jsx: "javascript", mjs: "javascript", cjs: "javascript",
  ts: "typescript", tsx: "typescript", mts: "typescript", cts: "typescript",
  py: "python", pyw: "python",
  json: "json", jsonc: "json",
  sh: "bash", bash: "bash", zsh: "bash",
  css: "css", scss: "scss",
  html: "xml", htm: "xml", xml: "xml", svg: "xml",
  sql: "sql",
  rs: "rust",
  go: "go",
  java: "java",
  c: "c", h: "c",
  cc: "cpp", cpp: "cpp", cxx: "cpp", hpp: "cpp", hxx: "cpp",
  cs: "csharp",
  yaml: "yaml", yml: "yaml",
  toml: "ini", ini: "ini", cfg: "ini",
  md: "markdown", mdx: "markdown",
  diff: "diff", patch: "diff",
  swift: "swift",
  kt: "kotlin", kts: "kotlin",
  rb: "ruby",
  php: "php",
  graphql: "graphql", gql: "graphql",
};

/** Resolve a registered highlight.js language name from a workspace file path. */
export function languageForPath(path: string): string | undefined {
  const base = path.split(/[\\/]/).pop()?.toLowerCase() ?? "";
  if (!base) return undefined;
  if (FILENAME_LANGUAGES[base]) return FILENAME_LANGUAGES[base];
  const dot = base.lastIndexOf(".");
  if (dot <= 0 || dot === base.length - 1) return undefined;
  const ext = base.slice(dot + 1);
  return EXTENSION_LANGUAGES[ext];
}

/** Highlight a single bounded line of code; returns undefined when plaintext, over limit, or engine not yet loaded. */
export function highlightCodeLine(
  line: string,
  language: string | undefined,
  engine: HighlightEngineModule | undefined = cachedHighlightEngine,
): string | undefined {
  if (!language || !line || line.length > MAX_HIGHLIGHT_LINE_LENGTH) return undefined;
  if (engine === undefined) return undefined;
  return engine.highlightSource(line, language);
}

function HighlightedCode({ source, language }: { readonly source: string; readonly language: string }): ReactNode {
  const engine = cachedHighlightEngine ?? use(loadHighlightEngine());
  const highlighted = useMemo(
    () => engine.highlightSource(source, language),
    [engine, source, language],
  );
  return (
    <code
      className={`language-${language}`}
      {...(highlighted === undefined ? {} : { dangerouslySetInnerHTML: { __html: highlighted } })}
    >
      {highlighted === undefined ? source : undefined}
    </code>
  );
}

export function MarkdownCodeBlock({ source, language, index }: {
  readonly source: string; readonly language: string; readonly index: string;
}): ReactNode {
  const { t } = useAppTranslation("markdown");
  const { t: common } = useAppTranslation("common");
  const [wrap, setWrap] = useState(false);
  const [expanded, setExpanded] = useState(false);
  const shouldHighlight = source.length <= 100_000 && isSupportedLanguage(language);
  const plainCode = <code className={language ? `language-${language}` : undefined}>{source}</code>;
  const long = source.split("\n").length > 18;
  const code = <div className={styles.code} data-wrap={wrap} data-expanded={expanded || !long}>
    <div className={styles.toolbar}>
      <span>{language || "text"}</span><div className={styles.actions}>
        <button type="button" data-ui-code-wrap aria-pressed={wrap} title={t("wrap")} aria-label={t("wrap")} onClick={() => setWrap(value => !value)}><WrapText size={16} /></button>
        {long && <button type="button" title={t(expanded ? "collapse" : "expand")} aria-label={t(expanded ? "collapse" : "expand")} onClick={() => setExpanded(value => !value)}>{expanded ? <ChevronsUp size={16} /> : <ChevronsDown size={16} />}</button>}
        <button type="button" data-ui-code-download title={t("downloadCode")} aria-label={t("downloadCode")} onClick={() => downloadCodeBlock(language, source)}><Download size={15} /></button>
        <ContentCopyButton kind="code" label={common("copyCode")} qaValue={index} getText={() => source} />
      </div>
    </div>
    <pre tabIndex={0}>
      {shouldHighlight ? (
        <Suspense fallback={plainCode}>
          <HighlightedCode source={source} language={language} />
        </Suspense>
      ) : (
        plainCode
      )}
    </pre>
  </div>;
  return language === "mermaid" && source.length <= 20_000 ? <MarkdownDiagram source={source}>{code}</MarkdownDiagram> : code;
}
