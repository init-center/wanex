import { describe, expect, it } from "vite-plus/test"
import { assertDesktopBundleShape } from "../scripts/preflight.mjs"

const asar = { bytes: 100, entries: ["/main.cjs", "/package.json", "/preload.cjs"] }
const budget = () => ({
  kind: "wanex.host-distribution-budget",
  targets: {
    "darwin-arm64": { desktop: {} },
    "win32-x64": { desktop: {} },
    "linux-x64": { desktop: {} }
  }
})

describe("current Desktop ASAR shape", () => {
  it("checks all declared Desktop shapes without a byte ceiling or rigid entry count", () => {
    expect(assertDesktopBundleShape(asar, budget())).toEqual(["darwin-arm64", "win32-x64", "linux-x64"])
    expect(assertDesktopBundleShape({ ...asar, bytes: 100_000_000 }, budget()))
      .toEqual(["darwin-arm64", "win32-x64", "linux-x64"])
    expect(assertDesktopBundleShape({ ...asar, entries: [...asar.entries, "/assets/icon.png"] }, budget()))
      .toEqual(["darwin-arm64", "win32-x64", "linux-x64"])
  })
  it.each([undefined, NaN, Infinity, -1, 0, 1.5, "100", Number.MAX_SAFE_INTEGER + 1])("rejects invalid measured bytes %s", (bytes) => {
    expect(() => assertDesktopBundleShape({ ...asar, bytes }, budget())).toThrow("invalid ASAR size")
  })
  it("rejects missing budgets, missing entrypoints, and forbidden source/node_modules entries", () => {
    expect(() => assertDesktopBundleShape(asar, {})).toThrow("invalid host distribution budget")
    expect(() => assertDesktopBundleShape(asar, { ...budget(), targets: {} })).toThrow("targets are missing")
    expect(() => assertDesktopBundleShape({ ...asar, bytes: 0 }, budget())).toThrow("invalid ASAR size")
    expect(() => assertDesktopBundleShape({ ...asar, entries: [...asar.entries, "/source.ts"] }, budget())).toThrow("unexpected ASAR entries")
    expect(() => assertDesktopBundleShape({ ...asar, entries: [...asar.entries, "/node_modules/pkg/index.js"] }, budget())).toThrow("unexpected ASAR entries")
    expect(() => assertDesktopBundleShape({ ...asar, entries: ["/main.cjs", "/package.json"] }, budget())).toThrow("unexpected ASAR entries")
  })
})
