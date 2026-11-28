/** Returns a random UUID via Web Crypto. */
export function randomUuid(): string {
  const fn = globalThis.crypto?.randomUUID;
  if (fn === undefined) {
    throw new Error("The browser client requires crypto.randomUUID");
  }
  return fn.call(globalThis.crypto);
}

/** Idempotency key for one user-initiated action; the same click replays safely. */
export function requestKey(prefix: string): string {
  return `${prefix}:${randomUuid()}`;
}
