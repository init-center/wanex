/** Bounded independent reads, preserving input order and each reader's guards. */
export async function readConcurrently<T, R>(items: readonly T[], read: (item: T) => Promise<R>): Promise<R[]> {
  const results: R[] = new Array(items.length);
  let next = 0;
  await Promise.all(Array.from({ length: Math.min(8, items.length) }, async () => {
    while (next < items.length) {
      const index = next++;
      results[index] = await read(items[index]!);
    }
  }));
  return results;
}
