import { availableParallelism, totalmem } from "node:os"

export function resolveCpuMemoryConcurrency(options = {}) {
  const parallelism = options.parallelism ?? availableParallelism()
  const memoryBytes = options.memoryBytes ?? totalmem()
  const bytesPerWorker = options.bytesPerWorker ?? 1024 ** 3
  assertPositiveInteger(parallelism, "available CPU parallelism")
  assertPositiveInteger(memoryBytes, "available memory budget")
  assertPositiveInteger(bytesPerWorker, "memory budget per worker")
  return Math.max(
    1,
    Math.min(parallelism, Math.floor(memoryBytes / bytesPerWorker))
  )
}

export function parsePositiveIntEnv(value, fallback, name) {
  if (value === undefined || value === "") return fallback
  if (!/^[1-9]\d*$/.test(value)) {
    throw new Error(`${name} must be a positive integer`)
  }
  const parsed = Number(value)
  if (!Number.isSafeInteger(parsed)) {
    throw new Error(`${name} must be a positive integer`)
  }
  return parsed
}

export async function runWithConcurrency(items, concurrency, worker) {
  assertPositiveInteger(concurrency, "concurrency")
  if (items.length === 0) return []
  const results = new Array(items.length)
  let nextIndex = 0
  const workerCount = Math.min(concurrency, items.length)
  await Promise.all(
    Array.from({ length: workerCount }, async () => {
      while (nextIndex < items.length) {
        const currentIndex = nextIndex
        nextIndex += 1
        results[currentIndex] = await worker(items[currentIndex], currentIndex)
      }
    })
  )
  return results
}

export function assertPositiveInteger(value, name) {
  if (!Number.isSafeInteger(value) || value < 1) {
    throw new Error(`${name} must be a positive integer`)
  }
}
