import type { Snapshot } from "@wanex/assistant-ui";

/** Reading previews only; never shared across Clients or persisted to disk. */
export class ConversationCache implements Iterable<[string, Snapshot]> {
  private readonly entries = new Map<string, { snapshot: Snapshot; bytes: number }>();
  private bytes = 0;
  constructor(private readonly maxEntries = 16, private readonly maxBytes = 8 * 1024 * 1024) {}
  has(key: string): boolean { return this.entries.has(key); }
  get(key: string): Snapshot | undefined { return this.entries.get(key)?.snapshot; }
  delete(key: string): void {
    const previous = this.entries.get(key);
    if (previous !== undefined) { this.bytes -= previous.bytes; this.entries.delete(key); }
  }
  set(key: string, snapshot: Snapshot): void {
    this.delete(key);
    const bytes = new TextEncoder().encode(JSON.stringify(snapshot)).byteLength;
    if (bytes > this.maxBytes) return;
    this.entries.set(key, { snapshot, bytes }); this.bytes += bytes;
    while (this.entries.size > this.maxEntries || this.bytes > this.maxBytes) this.delete(this.entries.keys().next().value!);
  }
  *[Symbol.iterator](): IterableIterator<[string, Snapshot]> {
    for (const [key, value] of this.entries) yield [key, value.snapshot];
  }
}
