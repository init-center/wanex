import type { IncomingMessage } from "node:http"
import { WebHostHttpError } from "./http-error.js"

export async function readJsonBody(
  request: IncomingMessage,
  maxBodyBytes: number
): Promise<unknown> {
  const chunks: Buffer[] = []
  let totalBytes = 0
  for await (const chunk of request) {
    const buffer = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk)
    totalBytes += buffer.byteLength
    if (totalBytes > maxBodyBytes) {
      throw new WebHostHttpError(
        413,
        "request_body_too_large",
        `request body exceeds ${maxBodyBytes} bytes`
      )
    }
    chunks.push(buffer)
  }
  const text = Buffer.concat(chunks).toString("utf8")
  if (text.trim().length === 0) {
    throw new WebHostHttpError(
      400,
      "invalid_http_request",
      "request body must contain JSON"
    )
  }
  try {
    return JSON.parse(text)
  } catch {
    throw new WebHostHttpError(
      400,
      "invalid_http_request",
      "request body must be valid JSON"
    )
  }
}
