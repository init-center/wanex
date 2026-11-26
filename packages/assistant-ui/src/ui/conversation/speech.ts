const DEFAULT_CHUNK_MAX_CHARS = 1_600;

/**
 * Convert Assistant Markdown into clean, natural spoken text without reading
 * raw code blocks, URLs, Markdown punctuation, or LaTeX syntax aloud.
 */
export function markdownToSpeechText(markdown: string): string {
  if (!markdown) return "";
  let text = markdown.replace(/\r\n/gu, "\n");
  // Drop fenced code blocks (triple backticks or tildes).
  text = text.replace(/```[\s\S]*?```/gu, " ").replace(/~~~[\s\S]*?~~~/gu, " ");
  // Drop block LaTeX formulas.
  text = text.replace(/\$\$[\s\S]*?\$\$/gu, " ");
  // Remove inline images ![alt](url).
  text = text.replace(/!\[([^\]]*)\]\([^)]*\)/gu, "$1");
  // Replace Markdown links [label](url) with readable label text.
  text = text.replace(/\[([^\]]+)\]\([^)]*\)/gu, "$1");
  // Strip bare http(s) URLs.
  text = text.replace(/https?:\/\/[^\s)>\]]+/gu, "");
  // Keep inline code text without backticks (drop long identifiers/paths if noisy).
  text = text.replace(/`([^`\n]+)`/gu, "$1");
  // Strip inline LaTeX markers while keeping plain symbols if short.
  text = text.replace(/\$([^$\n]{1,64})\$/gu, "$1");
  // Strip HTML tags.
  text = text.replace(/<\/?[a-zA-Z][^>]*>/gu, " ");
  // Strip Markdown table divider lines (e.g. | --- | :---: |).
  text = text.replace(/^\s*\|?(?:\s*:?-{2,}:?\s*\|)+\s*:?-{2,}:?\s*\|?\s*$/gmu, " ");
  // Replace table pipes with brief pauses.
  text = text.replace(/\|/gu, ", ");
  // Strip headings, blockquotes, horizontal rules, and list markers.
  text = text
    .replace(/^\s{0,3}#{1,6}\s+/gmu, "")
    .replace(/^\s*>\s?/gmu, "")
    .replace(/^\s*(?:[-*_]\s*){3,}$/gmu, " ")
    .replace(/^\s*(?:[-*+]|\d+\.)\s+(?:\[[ xX]\]\s+)?/gmu, "");
  // Strip emphasis/strikethrough markers (*, _, ~).
  text = text
    .replace(/(\*\*|__)(.*?)\1/gu, "$2")
    .replace(/(\*|_)(.*?)\1/gu, "$2")
    .replace(/~~(.*?)~~/gu, "$1");
  // Collapse paragraph breaks to sentence-friendly pauses and normalize whitespace.
  text = text
    .replace(/\n{2,}/gu, "\n")
    .replace(/[ \t]+/gu, " ")
    .replace(/\s*\n\s*/gu, "\n")
    .trim();
  return text;
}

/**
 * Split sanitized speech text into natural sentence-bounded chunks so long
 * replies play promptly without exceeding TTS provider character limits.
 */
export function chunkSpeechText(
  text: string,
  maxChars = DEFAULT_CHUNK_MAX_CHARS,
): readonly string[] {
  const normalized = text.trim();
  if (normalized.length === 0) return [];
  const limit = Math.max(120, Math.floor(maxChars));
  if (normalized.length <= limit) return [normalized];

  const paragraphs = normalized.split(/\n+/u).map((p) => p.trim()).filter(Boolean);
  const chunks: string[] = [];
  let current = "";

  const flush = () => {
    if (current.trim().length > 0) {
      chunks.push(current.trim());
      current = "";
    }
  };

  for (const para of paragraphs) {
    if (para.length <= limit) {
      if (current.length === 0) {
        current = para;
      } else if (current.length + 1 + para.length <= limit) {
        current = `${current}\n${para}`;
      } else {
        flush();
        current = para;
      }
      continue;
    }
    flush();
    // Split oversized paragraph by sentence boundaries (CJK & Latin punctuation).
    const sentences = para
      .split(/(?<=[。！？!?.;；])\s*/u)
      .map((s) => s.trim())
      .filter(Boolean);
    for (const sentence of sentences) {
      if (sentence.length <= limit) {
        if (current.length === 0) {
          current = sentence;
        } else if (current.length + 1 + sentence.length <= limit) {
          current = `${current} ${sentence}`;
        } else {
          flush();
          current = sentence;
        }
      } else {
        flush();
        for (let offset = 0; offset < sentence.length; offset += limit) {
          const slice = sentence.slice(offset, offset + limit).trim();
          if (slice.length > 0) chunks.push(slice);
        }
      }
    }
    flush();
  }
  flush();
  return chunks;
}

/** Detect spoken language hint for Web Speech API fallback (zh-CN vs active UI locale). */
export function detectSpeechLanguage(text: string, fallbackLang?: string): string {
  const cjkCount = (text.match(/[\u4e00-\u9fff]/gu) ?? []).length;
  if (cjkCount >= 2 || (cjkCount > 0 && cjkCount / Math.max(1, text.length) > 0.15)) {
    return "zh-CN";
  }
  if (fallbackLang && fallbackLang.trim().length > 0) {
    return fallbackLang.trim();
  }
  return "en-US";
}
