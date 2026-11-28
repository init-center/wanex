const MAX_CANONICAL_JSON_DEPTH = 128

export function canonicalJson(value: unknown): string {
  return serializeCanonicalJson(value, 0, new Set())
}

function serializeCanonicalJson(
  value: unknown,
  depth: number,
  ancestors: Set<object>
): string {
  if (depth > MAX_CANONICAL_JSON_DEPTH) {
    throw new Error("canonical JSON nesting exceeds maximum depth")
  }
  if (value === null || typeof value === "string" || typeof value === "boolean") {
    return JSON.stringify(value)
  }
  if (typeof value === "number") {
    if (!Number.isFinite(value)) {
      throw new Error("canonical JSON numbers must be finite")
    }
    return JSON.stringify(value)
  }
  if (typeof value === "object") {
    if (ancestors.has(value)) {
      throw new Error("canonical JSON values must not contain cycles")
    }
    ancestors.add(value)
    try {
      if (Array.isArray(value)) {
        return `[${value
          .map((item) =>
            item === undefined
              ? "null"
              : serializeCanonicalJson(item, depth + 1, ancestors)
          )
          .join(",")}]`
      }
      const record = value as Readonly<Record<string, unknown>>
      const entries = Object.keys(record)
        .filter((key) => record[key] !== undefined)
        .sort()
        .map(
          (key) =>
            `${JSON.stringify(key)}:${serializeCanonicalJson(record[key], depth + 1, ancestors)}`
        )
      return `{${entries.join(",")}}`
    } finally {
      ancestors.delete(value)
    }
  }
  throw new Error(`canonical JSON does not support value of type ${typeof value}`)
}
