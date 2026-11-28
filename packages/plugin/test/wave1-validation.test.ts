import { describe, expect, it } from "vite-plus/test"
import { expectPositiveNumber, isJsonValue } from "../src/internal-validation.js"

describe("Wave 1 plugin validation regressions", () => {
  it("rejects fractional values that truncate to 0 in expectPositiveNumber", () => {
    expect(() => expectPositiveNumber(0.5, "count")).toThrow("positive finite number")
    expect(() => expectPositiveNumber(0.99, "count")).toThrow("positive finite number")
    expect(expectPositiveNumber(1.9, "count")).toBe(1)
  })

  it("handles cyclic objects in isJsonValue without stack overflow", () => {
    const cyclic: Record<string, unknown> = { ok: true }
    cyclic.self = cyclic
    expect(isJsonValue(cyclic)).toBe(false)
  })
})
