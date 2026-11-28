import type { ExecutionOutput } from "./types.js"

// O(1)-amortized bounded head+tail byte capture: chunks are retained by reference
// and concatenated once in snapshot(), avoiding O(N^2) Buffer.concat loops.
export class BoundedExecutionCapture {
  private readonly headLimit: number
  private readonly tailLimit: number
  private readonly headChunks: Buffer[] = []
  private headBytes = 0
  private tailChunks: Buffer[] = []
  private tailBytes = 0
  private observed = 0

  constructor(readonly limitBytes: number) {
    if (!Number.isInteger(limitBytes) || limitBytes < 0) {
      throw new Error("execution output limit must be a non-negative integer")
    }
    this.headLimit = Math.ceil(limitBytes / 2)
    this.tailLimit = Math.floor(limitBytes / 2)
  }

  append(chunk: Uint8Array): void {
    const bytes = Buffer.from(chunk)
    if (bytes.byteLength === 0) return
    this.observed += bytes.byteLength
    let offset = 0

    if (this.headBytes < this.headLimit) {
      const take = Math.min(this.headLimit - this.headBytes, bytes.byteLength)
      this.headChunks.push(bytes.subarray(0, take))
      this.headBytes += take
      offset = take
    }

    if (this.tailLimit === 0 || offset >= bytes.byteLength) {
      return
    }
    const remainder = offset === 0 ? bytes : bytes.subarray(offset)
    if (remainder.byteLength >= this.tailLimit) {
      this.tailChunks = [remainder.subarray(remainder.byteLength - this.tailLimit)]
      this.tailBytes = this.tailLimit
      return
    }
    this.tailChunks.push(remainder)
    this.tailBytes += remainder.byteLength
    if (this.tailBytes > this.tailLimit * 2) {
      this.trimTail()
    }
  }

  snapshot(): ExecutionOutput {
    if (this.tailBytes > this.tailLimit) {
      this.trimTail()
    }
    const retained = Buffer.concat(
      [...this.headChunks, ...this.tailChunks],
      this.headBytes + this.tailBytes
    )
    return {
      bytes: retained,
      text: retained.toString("utf8"),
      observedBytes: this.observed,
      retainedBytes: retained.byteLength,
      truncated: this.observed > retained.byteLength
    }
  }

  private trimTail(): void {
    let drop = this.tailBytes - this.tailLimit
    if (drop <= 0) return
    let start = 0
    while (start < this.tailChunks.length && drop >= this.tailChunks[start]!.byteLength) {
      drop -= this.tailChunks[start]!.byteLength
      start += 1
    }
    const kept = this.tailChunks.slice(start)
    if (drop > 0 && kept.length > 0) {
      kept[0] = kept[0]!.subarray(drop)
    }
    this.tailChunks = kept
    this.tailBytes = this.tailLimit
  }
}
