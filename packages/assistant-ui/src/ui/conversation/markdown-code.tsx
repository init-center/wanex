import { ChevronsDown, ChevronsUp, Download, WrapText } from "../icons/index.js";
import { useMemo, useState, type ReactNode } from "react";
import { downloadCodeBlock } from "./export-markdown.js";
import hljs from "highlight.js/lib/core";
import javascript from "highlight.js/lib/languages/javascript";
import typescript from "highlight.js/lib/languages/typescript";
import python from "highlight.js/lib/languages/python";
import json from "highlight.js/lib/languages/json";
import bash from "highlight.js/lib/languages/bash";
import shell from "highlight.js/lib/languages/shell";
import css from "highlight.js/lib/languages/css";
import scss from "highlight.js/lib/languages/scss";
import xml from "highlight.js/lib/languages/xml";
import sql from "highlight.js/lib/languages/sql";
import rust from "highlight.js/lib/languages/rust";
import go from "highlight.js/lib/languages/go";
import java from "highlight.js/lib/languages/java";
import c from "highlight.js/lib/languages/c";
import cpp from "highlight.js/lib/languages/cpp";
import csharp from "highlight.js/lib/languages/csharp";
import yaml from "highlight.js/lib/languages/yaml";
import ini from "highlight.js/lib/languages/ini";
import markdown from "highlight.js/lib/languages/markdown";
import diff from "highlight.js/lib/languages/diff";
import swift from "highlight.js/lib/languages/swift";
import kotlin from "highlight.js/lib/languages/kotlin";
import ruby from "highlight.js/lib/languages/ruby";
import php from "highlight.js/lib/languages/php";
import dockerfile from "highlight.js/lib/languages/dockerfile";
import graphql from "highlight.js/lib/languages/graphql";
import makefile from "highlight.js/lib/languages/makefile";
import plaintext from "highlight.js/lib/languages/plaintext";
import { useAppTranslation } from "../../i18n/provider.js";
import { ContentCopyButton } from "./content-copy.js";
import { MarkdownDiagram } from "./markdown-diagram.js";
import styles from "./markdown.module.css";

for (const [name, definition] of Object.entries({
  javascript, typescript, python, json, bash, shell, css, scss, xml, sql, rust,
  go, java, c, cpp, csharp, yaml, ini, markdown, diff, swift, kotlin, ruby, php,
  dockerfile, graphql, makefile, plaintext,
})) hljs.registerLanguage(name, definition);
hljs.registerAliases(["js", "jsx", "mjs", "cjs"], { languageName: "javascript" });
hljs.registerAliases(["ts", "tsx", "mts", "cts"], { languageName: "typescript" });
hljs.registerAliases(["py"], { languageName: "python" });
hljs.registerAliases(["sh", "zsh"], { languageName: "bash" });
hljs.registerAliases(["html", "svg"], { languageName: "xml" });
hljs.registerAliases(["rs"], { languageName: "rust" });
hljs.registerAliases(["yml"], { languageName: "yaml" });
hljs.registerAliases(["toml"], { languageName: "ini" });
hljs.registerAliases(["md"], { languageName: "markdown" });
hljs.registerAliases(["cs"], { languageName: "csharp" });
hljs.registerAliases(["rb"], { languageName: "ruby" });
hljs.registerAliases(["docker"], { languageName: "dockerfile" });
hljs.registerAliases(["text", "txt"], { languageName: "plaintext" });

const MAX_HIGHLIGHT_LINE_LENGTH = 4_000;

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

/** Highlight a single bounded line of code; returns undefined when plaintext or over limit. */
export function highlightCodeLine(line: string, language: string | undefined): string | undefined {
  if (!language || !line || line.length > MAX_HIGHLIGHT_LINE_LENGTH) return undefined;
  if (hljs.getLanguage(language) === undefined) return undefined;
  try {
    return hljs.highlight(line, { language, ignoreIllegals: true }).value;
  } catch {
    return undefined;
  }
}

export function MarkdownCodeBlock({ source, language, index }: {
  readonly source: string; readonly language: string; readonly index: string;
}): ReactNode {
  const { t } = useAppTranslation("markdown");
  const { t: common } = useAppTranslation("common");
  const [wrap, setWrap] = useState(false);
  const [expanded, setExpanded] = useState(false);
  const highlighted = useMemo(() => source.length <= 100_000 && hljs.getLanguage(language) !== undefined
    ? hljs.highlight(source, { language, ignoreIllegals: true }).value : undefined, [source, language]);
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
    <pre tabIndex={0}><code className={language ? `language-${language}` : undefined} {...(highlighted === undefined ? {} : { dangerouslySetInnerHTML: { __html: highlighted } })}>{highlighted === undefined ? source : undefined}</code></pre>
  </div>;
  return language === "mermaid" && source.length <= 20_000 ? <MarkdownDiagram source={source}>{code}</MarkdownDiagram> : code;
}
