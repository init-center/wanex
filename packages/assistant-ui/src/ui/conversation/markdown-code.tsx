import { ChevronsDown, ChevronsUp, WrapText } from "../icons/index.js";
import { useMemo, useState, type ReactNode } from "react";
import hljs from "highlight.js/lib/core";
import javascript from "highlight.js/lib/languages/javascript";
import typescript from "highlight.js/lib/languages/typescript";
import python from "highlight.js/lib/languages/python";
import json from "highlight.js/lib/languages/json";
import bash from "highlight.js/lib/languages/bash";
import css from "highlight.js/lib/languages/css";
import xml from "highlight.js/lib/languages/xml";
import sql from "highlight.js/lib/languages/sql";
import rust from "highlight.js/lib/languages/rust";
import { useAppTranslation } from "../../i18n/provider.js";
import { ContentCopyButton } from "./content-copy.js";
import { MarkdownDiagram } from "./markdown-diagram.js";
import styles from "./markdown.module.css";

for (const [name, definition] of Object.entries({ javascript, typescript, python, json, bash, css, xml, sql, rust })) hljs.registerLanguage(name, definition);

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
        <ContentCopyButton kind="code" label={common("copyCode")} qaValue={index} getText={() => source} />
      </div>
    </div>
    <pre tabIndex={0}><code className={language ? `language-${language}` : undefined} {...(highlighted === undefined ? {} : { dangerouslySetInnerHTML: { __html: highlighted } })}>{highlighted === undefined ? source : undefined}</code></pre>
  </div>;
  return language === "mermaid" && source.length <= 20_000 ? <MarkdownDiagram source={source}>{code}</MarkdownDiagram> : code;
}
