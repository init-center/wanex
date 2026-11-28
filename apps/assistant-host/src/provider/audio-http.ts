export function isLoopbackHost(hostname: string): boolean {
  const lower = hostname.toLowerCase()
  if (lower === "localhost" || lower === "::1" || lower === "[::1]") return true
  const parts = lower.split(".")
  return (
    parts.length === 4 &&
    parts[0] === "127" &&
    parts.every((part) => /^\d{1,3}$/.test(part) && Number(part) <= 255)
  )
}

export function normalizeHttpBaseUrl(
  raw: string | undefined,
  fallback?: string
): string | undefined {
  const candidate = (raw ?? fallback ?? "").trim()
  if (candidate.length === 0 || candidate.length > 2_048) return undefined
  let parsed: URL
  try {
    parsed = new URL(candidate)
  } catch {
    return undefined
  }
  if (parsed.protocol !== "http:" && parsed.protocol !== "https:") return undefined
  if (parsed.username.length > 0 || parsed.password.length > 0) return undefined
  return candidate.replace(/\/+$/, "")
}

export function urlOrigin(raw: string | undefined): string | undefined {
  if (!raw) return undefined
  try {
    return new URL(raw).origin
  } catch {
    return undefined
  }
}

export function normalizeAudioIdentifier(
  raw: string | undefined,
  maxLen = 200
): string | undefined {
  const value = raw?.trim()
  if (!value || value.length > maxLen || /[\x00-\x1f\x7f]/.test(value)) return undefined
  return value
}

export async function extractProviderErrorDetail(response: Response): Promise<string> {
  let detail = `status ${response.status}`
  try {
    const raw = await response.text()
    const parsed = JSON.parse(raw) as { error?: { message?: unknown } }
    if (typeof parsed?.error?.message === "string" && parsed.error.message.trim().length > 0) {
      detail = parsed.error.message.trim().slice(0, 240)
    }
  } catch {
    // Keep HTTP status fallback.
  }
  return detail
}
