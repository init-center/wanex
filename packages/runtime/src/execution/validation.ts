export function requireOpaqueId(value: string, label: string): void {
  if (!/^[A-Za-z0-9_.:-]{1,256}$/u.test(value)) {
    throw new Error(`execution ${label} is invalid`);
  }
}

export function positiveInteger(value: number, label: string): void {
  if (!Number.isSafeInteger(value) || value <= 0) {
    throw new Error(`execution ${label} must be a positive integer`);
  }
}

export function deepFreeze<T>(value: T, seen = new WeakSet<object>()): T {
  if (value === null || typeof value !== "object") {
    return value;
  }
  if (Object.isFrozen(value) || seen.has(value)) {
    return value;
  }
  seen.add(value);
  for (const item of Object.values(value as Record<string, unknown>)) {
    deepFreeze(item, seen);
  }
  return Object.freeze(value);
}
