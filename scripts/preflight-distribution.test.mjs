import { beforeEach, describe, expect, it, vi } from "vite-plus/test"
import {
  createDistributionPreflightSteps,
  parseDistributionPreflightArgs,
  runDistributionPreflight
} from "./preflight-distribution.mjs"
import { runProcessStep } from "./process-step.mjs"

vi.mock("./process-step.mjs", () => ({ runProcessStep: vi.fn() }))
beforeEach(() => vi.mocked(runProcessStep).mockReset())

describe("distribution preflight", () => {
  it("parses explicit interactive opt-in and rejects unknown flags", () => {
    expect(parseDistributionPreflightArgs([])).toEqual({ interactive: false })
    expect(parseDistributionPreflightArgs(["--", "--interactive"])).toEqual({ interactive: true })
    expect(() => parseDistributionPreflightArgs(["--unknown"])).toThrow(
      "unknown distribution preflight argument: --unknown"
    )
  })

  it("keeps default local preflight background-safe and explicit", () => {
    const steps = createDistributionPreflightSteps()

    const indexOfArg = (arg) => steps.findIndex((step) => step.args.includes(arg))
    const dependencyAudit = indexOfArg("security:js")
    expect(dependencyAudit).toBeGreaterThan(-1)
    expect(steps.slice(0, dependencyAudit).every((step) => step.command === "git")).toBe(true)
    expect(dependencyAudit).toBeLessThan(indexOfArg("apps/desktop/scripts/preflight.mjs"))
    expect(indexOfArg("apps/desktop/scripts/preflight.mjs")).toBeGreaterThan(-1)
    expect(indexOfArg("test/distribution.test.mjs")).toBeGreaterThan(-1)
    expect(steps.every((step) => !step.args.includes("verify"))).toBe(true)
    expect(steps.every((step) => !step.args.includes("--interactive"))).toBe(true)
    const serverProof = steps.findIndex((step) => step.name === "Server distribution proof")
    const nativeProof = steps.findIndex((step) => step.name === "Native Runtime proof")
    const tuiProof = steps.findIndex((step) => step.name === "Installed TUI distribution proof")
    expect(serverProof).toBeGreaterThan(-1)
    expect(nativeProof).toBeGreaterThan(-1)
    expect(tuiProof).toBeGreaterThan(nativeProof)
    if (process.platform === "darwin" || process.platform === "win32" || process.platform === "linux") {
      const electron = steps.findIndex((step) => step.name === "Electron artifact preparation")
      const desktop = steps.findIndex((step) => step.name === "Installed Desktop proof")
      expect(electron).toBeGreaterThan(-1)
      expect(desktop).toBeGreaterThan(electron)
      expect(nativeProof).toBeGreaterThan(desktop)
      expect(steps.find((step) => step.name === "Desktop distribution receipt")).toBeUndefined()
      expect(steps.find((step) => step.name === "Host distribution audit")).toBeUndefined()
    } else {
      expect(steps.findIndex((step) => step.name === "Host distribution audit")).toBeGreaterThan(tuiProof)
    }
    expect(steps.find((step) => step.name === "Server distribution proof")).toEqual({
      name: "Server distribution proof",
      command: "pnpm",
      args: ["proof:server-distribution", "--", "--target", `${process.platform}-${process.arch}`]
    })
  })

  it("includes native, performance, receipt, and host audit steps in interactive mode on Desktop hosts", () => {
    const steps = createDistributionPreflightSteps({
      interactive: true,
      platform: "darwin",
      arch: "arm64"
    })
    const electron = steps.findIndex((step) => step.name === "Electron artifact preparation")
    const desktop = steps.findIndex((step) => step.name === "Installed Desktop proof")
    const desktopNative = steps.findIndex((step) => step.name === "Installed Desktop native interaction proof")
    const desktopPerf = steps.findIndex((step) => step.name === "Installed Desktop performance proof")
    const nativeProof = steps.findIndex((step) => step.name === "Native Runtime proof")
    const tuiProof = steps.findIndex((step) => step.name === "Installed TUI distribution proof")
    const receipt = steps.findIndex((step) => step.name === "Desktop distribution receipt")
    const audit = steps.findIndex((step) => step.name === "Host distribution audit")
    expect(electron).toBeGreaterThan(-1)
    expect(desktop).toBeGreaterThan(electron)
    expect(desktopNative).toBe(desktop + 1)
    expect(desktopPerf).toBe(desktopNative + 1)
    expect(nativeProof).toBeGreaterThan(desktopPerf)
    expect(tuiProof).toBeGreaterThan(nativeProof)
    expect(receipt).toBeGreaterThan(tuiProof)
    expect(audit).toBeGreaterThan(receipt)
    expect(steps[desktopNative].args).toEqual(["proof:desktop", "--", "--suite", "native", "--interactive"])
    expect(steps[desktopPerf].args).toEqual(["proof:desktop", "--", "--suite", "performance", "--interactive"])
  })

  it("treats Linux as a full Desktop host across background and interactive preflight modes", () => {
    const background = createDistributionPreflightSteps({
      interactive: false,
      platform: "linux",
      arch: "x64"
    })
    expect(background.find((step) => step.name === "Installed Desktop proof")).toBeDefined()
    expect(background.find((step) => step.name === "Host distribution audit")).toBeUndefined()

    const interactive = createDistributionPreflightSteps({
      interactive: true,
      platform: "linux",
      arch: "x64"
    })
    expect(interactive.find((step) => step.name === "Desktop distribution receipt")).toBeDefined()
    expect(interactive.find((step) => step.name === "Host distribution audit")).toEqual({
      name: "Host distribution audit",
      command: "pnpm",
      args: [
        "audit:host-distribution",
        "--",
        "--target",
        "linux-x64",
        "--tui-receipt",
        "target/distribution/tui/installed-proof.json",
        "--desktop-distribution-receipt",
        "target/distribution/desktop/desktop-distribution-receipt.json"
      ]
    })
  })

  it("awaits each check before starting another", async () => {
    let release
    vi.mocked(runProcessStep).mockImplementationOnce(() => new Promise((resolve) => { release = resolve }))
    const result = runDistributionPreflight()
    expect(runProcessStep).toHaveBeenCalledTimes(1)
    release()
    await result
    expect(runProcessStep).toHaveBeenCalledTimes(createDistributionPreflightSteps().length)
  })

  it("stops on a failed check without running later proofs", async () => {
    vi.mocked(runProcessStep).mockRejectedValueOnce(new Error("check failed"))
    await expect(runDistributionPreflight()).rejects.toThrow("check failed")
    expect(runProcessStep).toHaveBeenCalledTimes(1)
  })

  it("stops at a dependency audit failure before building or running installed proofs", async () => {
    vi.mocked(runProcessStep)
      .mockResolvedValueOnce(undefined)
      .mockResolvedValueOnce(undefined)
      .mockRejectedValueOnce(new Error("dependency advisory found"))
    await expect(runDistributionPreflight()).rejects.toThrow("dependency advisory found")
    expect(runProcessStep).toHaveBeenCalledTimes(3)
    expect(vi.mocked(runProcessStep).mock.calls.at(-1)[0].args).toEqual(["security:js"])
  })
})
