import type { LocalCatalogProviderId, LocalModelCandidateMetadata } from "./types.js"

// Reviewed 2026-10-19. These exact IDs repair missing evidence in old caches and
// ID-only discovery. Never apply official lifecycle rules to custom services.
// https://developers.openai.com/api/docs/deprecations
const OPENAI_RETIRED_OR_DEPRECATED = new Set([
  // Official image tool guide reviewed 2026-11-15: shut down 2026-10-23.
  "gpt-image-1",
  // 2026-04-22 announcement: shutdown 2026-10-23, already deprecated today.
  "gpt-3.5-turbo", "gpt-3.5-turbo-0125", "gpt-3.5-turbo-completions",
  "gpt-4", "gpt-4-0613", "gpt-4-0613-completions",
  "gpt-4-completions", "gpt-4-1106-preview",
  "gpt-4-turbo", "gpt-4-turbo-2024-04-09", "gpt-4-turbo-completions",
  "gpt-4.1-nano", "gpt-4.1-nano-2025-04-14", "gpt-4o-2024-05-13",
  "o1", "o1-2024-12-17", "o1-pro", "o1-pro-2025-03-19",
  "o3-mini", "o3-mini-2025-01-31", "o4-mini", "o4-mini-2025-04-16",
  "ft-o4-mini-2025-04-16",
  // 2026-10-14 announcement: shutdown 2027-01-14. Exact aliases also marked
  // Deprecated at /api/docs/models/{gpt-4o,gpt-4o-mini,gpt-4.1,gpt-4.1-mini}.
  "gpt-4o", "gpt-4o-2024-08-06", "gpt-4o-2024-11-20",
  "gpt-4o-mini", "gpt-4o-mini-2024-07-18",
  "gpt-4.1", "gpt-4.1-2025-04-14", "gpt-4.1-mini", "gpt-4.1-mini-2025-04-14",
  // 2026-10-01 announcement: shutdown 2027-04-01.
  "gpt-5.3-codex", "gpt-5.4-nano", "gpt-5.1",
  // 2026-06-11 announcement: shutdown 2026-12-11. o3/o3-pro aliases are
  // explicitly Deprecated at https://developers.openai.com/api/docs/models/o3
  // and https://developers.openai.com/api/docs/models/o3-pro.
  "gpt-5-2025-08-07", "gpt-5-mini-2025-08-07",
  "gpt-5-nano-2025-08-07", "gpt-5-pro-2025-10-06",
  "o3", "o3-2025-04-16", "o3-pro", "o3-pro-2025-06-10",
  // 2026-04-22 announcement: shutdown 2026-07-23.
  "gpt-5-chat-latest", "gpt-5-codex", "gpt-5.1-chat-latest",
  "gpt-5.1-codex", "gpt-5.1-codex-max", "gpt-5.1-codex-mini",
  "gpt-5.2-codex", "gpt-audio-mini-2025-10-06", "gpt-realtime-mini-2025-10-06",
  "o3-deep-research", "o3-deep-research-2025-06-26",
  "o4-mini-deep-research", "o4-mini-deep-research-2025-06-26",
  "computer-use-preview", "computer-use-preview-2025-03-11",
  "gpt-4o-mini-search-preview-2025-03-11", "gpt-4o-search-preview-2025-03-11",
  // 2026-05-08: chat aliases closed 2026-08-10; 2026-09-11: Cyber closed 10-01.
  "gpt-5.2-chat-latest", "gpt-5.3-chat-latest", "gpt-5.4-cyber",
  // 2026-07-20 announcement: shutdown 2027-01-20.
  "gpt-audio", "gpt-audio-mini", "gpt-4o-audio", "gpt-4o-mini-audio",
  "gpt-4o-realtime", "gpt-4o-mini-realtime", "gpt-realtime", "gpt-realtime-mini",
  "gpt-4o-mini-transcribe-2025-03-20",
  // 2026-10-01 TTS / 2026-08-26 transcription: shutdown Jan 6 / Feb 26, 2027.
  "tts-1", "tts-1-hd", "gpt-4o-mini-tts-2025-03-20", "gpt-4o-mini-tts-2025-12-15",
  "whisper-1", "gpt-4o-transcribe", "gpt-4o-mini-transcribe", "gpt-4o-transcribe-diarize",
  // 2026-03-24: Sora closed 2026-09-24; 2025-11-14: DALL-E closed 2026-05-12.
  "sora-2", "sora-2-pro", "sora-2-2025-10-06", "sora-2-2025-12-08",
  "sora-2-pro-2025-10-06", "dall-e-2", "dall-e-3",
  // 2025-11-18 / 2025-11-17: closed 2026-02-17 / 2026-02-12.
  "chatgpt-4o-latest", "codex-mini-latest",
  // 2025-09-26: legacy models closed 2026-09-28 and 2026-03-26.
  "gpt-3.5-turbo-1106", "gpt-3.5-turbo-instruct", "babbage-002", "davinci-002",
  "gpt-4-0314", "gpt-4-0125-preview", "gpt-4-turbo-preview", "gpt-4-turbo-preview-completions",
  // 2025-09-15: closed 2026-05-07; 2025-06-10: dated previews closed 2025-10-10.
  "gpt-4o-realtime-preview", "gpt-4o-mini-realtime-preview",
  "gpt-4o-realtime-preview-2024-12-17", "gpt-4o-realtime-preview-2025-06-03",
  "gpt-4o-audio-preview", "gpt-4o-mini-audio-preview",
  "gpt-4o-realtime-preview-2024-10-01", "gpt-4o-audio-preview-2024-10-01",
  // 2025-04-28: moderation closed 2025-10-27; o1 preview/mini July 28/Oct 27.
  "text-moderation-latest", "text-moderation-stable", "text-moderation-007",
  "o1-preview", "o1-mini",
  // 2025-04-14: GPT-4.5 closed 2025-07-14.
  "gpt-4.5-preview",
  // 2024-06-06: 32K closed 2025-06-06; vision preview closed 2024-12-06.
  "gpt-4-32k", "gpt-4-32k-0613", "gpt-4-32k-0314",
  "gpt-4-vision-preview", "gpt-4-1106-vision-preview"
])

const OPENAI_NON_CONVERSATION = new Set([
  // https://models.dev/api.json, retrieved 2026-10-19: exact text-embedding and
  // gpt-image families (including misleading text-output metadata).
  "text-embedding-3-small", "text-embedding-3-large", "text-embedding-ada-002",
  "gpt-image-1", "gpt-image-1-mini", "gpt-image-1.5", "gpt-image-2", "gpt-image-2.5-sunburst", "gpt-image-2.5-flare",
  "chatgpt-image-latest",
  // https://developers.openai.com/api/docs/models/omni-moderation-latest
  // identifies moderation purpose and this exact snapshot, reviewed 2026-10-19.
  "omni-moderation-latest", "omni-moderation-2024-09-26",
  // https://developers.openai.com/api/docs/models/gpt-realtime-2.1
  // Realtime transport, not this Host's conversation protocol; not a retirement.
  "gpt-realtime-2.1"
])

// https://platform.claude.com/docs/en/about-claude/model-deprecations
// Pre-4.6 alias mapping (not a prefix rule):
// https://platform.claude.com/docs/en/about-claude/models/model-ids-and-versions
const ANTHROPIC_RETIRED_OR_DEPRECATED = new Set([
  // 2026-09-30: Sonnet 4.5 deprecated, scheduled retirement 2026-11-30.
  "claude-sonnet-4-5", "claude-sonnet-4-5-20250929",
  // 2026-06-05: Opus 4.1 retired 2026-08-05.
  "claude-opus-4-1", "claude-opus-4-1-20250805",
  // 2026-04-14: Opus/Sonnet 4 retired 2026-06-15.
  "claude-opus-4-20250514", "claude-sonnet-4-20250514",
  // 2025-10-28 / 2025-12-19: Sonnet 3.7 / Haiku 3.5 retired 2026-02-19.
  "claude-3-7-sonnet-20250219", "claude-3-5-haiku-20241022",
  // 2026-02-19: Haiku 3 retired 2026-04-20.
  "claude-3-haiku-20240307",
  // 2025-08-13: Sonnet 3.5 retired 2025-10-28.
  "claude-3-5-sonnet-20240620", "claude-3-5-sonnet-20241022",
  // 2025-06-30: Opus 3 retired 2026-01-05.
  "claude-3-opus-20240229",
  // 2025-01-21: Claude 2/2.1/Sonnet 3 retired 2025-07-21.
  "claude-3-sonnet-20240229", "claude-2.0", "claude-2.1",
  // Current status table: deprecated 2026-06-09; retirement date unannounced.
  "claude-mythos-preview"
])

const DEEPSEEK_RETIRED_OR_DEPRECATED = new Set([
  // https://api-docs.deepseek.com/news/news260424/: closed 2026-07-24.
  "deepseek-chat", "deepseek-reasoner",
  // https://api-docs.deepseek.com/updates/, 2026-09-10: old V4 Flash models
  // retired; these IDs temporarily reroute to V4.1. NOT a claim the aliases
  // fail today. deepseek-flash and deepseek-v4-pro remain unaffected.
  "deepseek-v4-flash", "deepseek-v4-flash-vision-exp"
])

export function hasOfficialCandidateExclusion(
  providerId: LocalCatalogProviderId,
  modelId: string
): boolean {
  return hasOfficialLifecycleExclusion(providerId, modelId) || providerId === "openai" && OPENAI_NON_CONVERSATION.has(modelId)
}

export function hasOfficialLifecycleExclusion(providerId: LocalCatalogProviderId, modelId: string): boolean {
  switch (providerId) {
    case "openai": return OPENAI_RETIRED_OR_DEPRECATED.has(modelId)
    case "anthropic": return ANTHROPIC_RETIRED_OR_DEPRECATED.has(modelId)
    case "deepseek": return DEEPSEEK_RETIRED_OR_DEPRECATED.has(modelId)
    default: return false
  }
}

const NON_CONVERSATION_PURPOSES = new Set([
  "embedding", "embeddings", "text-embedding", "rerank", "reranking",
  "moderation", "image-generation", "image_generation", "text-to-image",
  "speech", "text-to-speech", "transcription", "video-generation", "realtime"
])
const NON_CONVERSATION_FAMILIES = new Set([
  "text-embedding", "gpt-image", "whisper", "tts", "sora", "moderation"
])

// Only recognized, bounded metadata is projected. Names, tool_call, arbitrary
// upstream strings and provider-owned capabilities are not eligibility evidence.
export function projectCandidateMetadata(
  model: Readonly<Record<string, unknown>>
): LocalModelCandidateMetadata | undefined {
  const modalities = typeof model.modalities === "object" && model.modalities !== null
    ? model.modalities as Record<string, unknown> : undefined
  const purpose = (typeof model.purpose === "string" &&
    NON_CONVERSATION_PURPOSES.has(model.purpose)) ||
    (typeof model.family === "string" && NON_CONVERSATION_FAMILIES.has(model.family)) ||
    excludesText(modalities?.input) || excludesText(modalities?.output)
    ? "non-conversation" : undefined
  const lifecycle = model.status === "retired" || model.status === "shutdown" ? "retired"
    : model.status === "deprecated" || hasShutdownDate(model.shutdown_date) ? "deprecated"
      : undefined
  return purpose === undefined && lifecycle === undefined ? undefined : {
    ...(purpose === undefined ? {} : { purpose }),
    ...(lifecycle === undefined ? {} : { lifecycle })
  }
}

function excludesText(value: unknown): boolean {
  return Array.isArray(value) && value.length > 0 && value.length <= 6 &&
    value.every((item) => ["text", "image", "audio", "video", "pdf"].includes(item)) &&
    !value.includes("text")
}

function hasShutdownDate(value: unknown): boolean {
  // GET /v1/models documents an optional YYYY-MM-DD shutdown_date (or null).
  // An announced future date means deprecated for suggestions, not unavailable.
  if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false
  const date = new Date(`${value}T00:00:00Z`)
  return Number.isFinite(date.getTime()) && date.toISOString().slice(0, 10) === value
}
