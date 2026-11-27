import { createHash } from "node:crypto"
import { canonicalJson, type JsonValue } from "@wanex/protocol"

export { canonicalJson }

export function digestCanonicalJson(value: JsonValue): string {
  return createHash("sha256").update(canonicalJson(value)).digest("hex")
}
