import { describe, expect, it } from "vite-plus/test"
import {
  auditHostDistributionData as auditData,
  parseHostDistributionAuditArgs
} from "./audit-host-distribution.mjs"
import { createDesktopDistributionReceipt } from "./desktop-distribution-receipt.mjs"
import {
  summarizeDesktopSamples
} from "../apps/desktop/scripts/metrics.mjs"
import { summarizeNativeRuntimeSamples } from "./native-runtime-metrics.mjs"

describe("host distribution budget", () => {
  it.each([
    [0, "journeyPreparation", "Desktop cold journey preparation ms"],
    [0, "rendererPostSettlement", "Desktop cold Renderer post-settlement ms"],
    [1, "journeyPreparation", "Desktop warm journey preparation maximum ms"],
    [1, "rendererPostSettlement", "Desktop warm Renderer post-settlement maximum ms"]
  ])("bounds sample %i %s independently", (sampleIndex, metric, failureLabel) => {
    const desktop = desktopReceipt()
    desktop.performance.samples[sampleIndex].runtime.timingsMs[metric] = 101
    desktop.performance.summary = summarizeDesktopSamples(desktop.performance.samples)
    const result = auditHostDistributionData({
      targetId: "darwin-arm64",
      budget: budget(true),
      native: darwinNativeReceipt(),
      desktop,
      desktopDistribution: distributionReceipt(desktop, darwinNativeReceipt())
    })
    expect(result.failures).toEqual([
      expect.stringContaining(failureLabel)
    ])
  })

  it("parses only explicit audit paths and target", () => {
    expect(parseHostDistributionAuditArgs([
      "--",
      "--target",
      "linux-x64",
      "--budget",
      "budget.json",
      "--desktop-distribution-receipt",
      "desktop-distribution.json",
      "--tui-receipt",
      "tui.json"
    ])).toMatchObject({
      targetId: "linux-x64",
      budgetPath: expect.stringMatching(/budget\.json$/),
      desktopDistributionReceiptPath: expect.stringMatching(/desktop-distribution\.json$/),
      tuiReceiptPath: expect.stringMatching(/tui\.json$/)
    })
    expect(() => parseHostDistributionAuditArgs(["--unknown"]))
      .toThrow("unknown host distribution audit argument")
  })

  it("accepts a headless receipt within its runtime contract", () => {
    expect(auditHostDistributionData({
      targetId: "linux-x64",
      budget: budget(false),
      native: nativeReceipt()
    })).toMatchObject({
      ok: true,
      targetId: "linux-x64",
      failures: []
    })
  })

  it("keeps performance evidence separate and bound to the functional application artifact", () => {
    const desktop = desktopReceipt()
    const request = { targetId: "darwin-arm64", budget: budget(true), native: darwinNativeReceipt(), desktop,
      desktopDistribution: distributionReceipt(desktop, darwinNativeReceipt()) }
    expect(() => auditData(request)).toThrow("Desktop performance receipt")
    for (const performance of [
      { ...desktop.performance, acceptance: { suite: "integration", mode: "background" } },
      { ...desktop.performance, immutableResources: { appAsarSha256: "c".repeat(64) } },
      { ...desktop.performance, ok: false },
      { ...desktop.performance, noOwnedProcessAfterRun: false },
    ]) {
      expect(auditData({ ...request, desktopPerformance: performance }).ok).toBe(false)
    }
    expect(auditData({ ...request, desktop: { ...desktop, acceptance: { suite: "performance", mode: "interactive" } },
      desktopPerformance: desktop.performance }).failures).toEqual(expect.arrayContaining([expect.stringContaining("Desktop integration suite")]))
  })

  it("accepts an installed TUI receipt within its target contract", () => {
    expect(auditHostDistributionData({
      targetId: "linux-x64",
      budget: budgetWithTui(),
      native: nativeReceipt(),
      tui: tuiReceipt()
    })).toMatchObject({
      ok: true,
      targetId: "linux-x64",
      failures: [],
      observed: {
        tui: {
          ptyMode: "pty",
          terminalRestored: true
        }
      }
    })
  })

  it("reports TUI closure and authorization violations", () => {
    const tui = tuiReceipt()
    tui.distribution.staging.hasNodeModules = true
    tui.line.providerAuthorized = false
    const result = auditHostDistributionData({
      targetId: "linux-x64",
      budget: budgetWithTui(),
      native: nativeReceipt(),
      tui
    })
    expect(result.ok).toBe(false)
    expect(result.failures).toEqual(expect.arrayContaining([
      expect.stringContaining("TUI staging node_modules exclusion"),
      expect.stringContaining("TUI installed line provider authorization")
    ]))
  })

  it("reports native timing and Desktop integrity violations regardless of size", () => {
    const native = nativeReceipt()
    const desktop = desktopReceipt()
    const desktopDistribution = distributionReceipt(desktop, {
      ...native,
      target: darwinTarget()
    })
    native.artifact.bytes = 101
    native.samples.forEach((sample) => {
      sample.timingsMs.total = 101
    })
    native.summary = summarizeNativeRuntimeSamples(native.samples)
    desktop.packaged.unpackedBytes = 101
    desktop.packaged.hasApplicationNodeModules = true
    desktop.performance.samples[0].runtime.timingsMs.interactiveTotal = 201
    desktop.performance.summary = summarizeDesktopSamples(desktop.performance.samples)
    const result = auditHostDistributionData({
      targetId: "darwin-arm64",
      budget: budget(true),
      native: { ...native, target: darwinTarget() },
      desktop,
      desktopDistribution
    })
    expect(result.ok).toBe(false)
    expect(result.failures).toEqual(expect.arrayContaining([
      expect.stringContaining("native total median ms"),
      expect.stringContaining("Desktop installed package bytes"),
      expect.stringContaining("Desktop node_modules exclusion"),
      expect.stringContaining("Desktop cold interactive total hard maximum ms")
    ]))
  })

  it("reports large native, Desktop and TUI artifacts without byte ceilings", () => {
    const native = darwinNativeReceipt()
    native.artifact.bytes = 100_000_000
    const desktop = desktopReceipt()
    Object.assign(desktop.packaged, {
      unpackedBytes: 1_000_000_000,
      asarBytes: 100_000_000,
      nativeBytes: 100_000_000,
      credentialBytes: 10_000_000
    })
    desktop.installed.packageBytes = desktop.packaged.unpackedBytes
    expect(auditHostDistributionData({
      targetId: "darwin-arm64", budget: budget(true), native, desktop,
      desktopDistribution: distributionReceipt(desktop, native)
    })).toMatchObject({
      ok: true, failures: [],
      observed: { native: { executableBytes: 100_000_000 }, desktop: { unpackedBytes: 1_000_000_000 } }
    })
    const tui = tuiReceipt()
    tui.distribution.staging.bytes = 100_000_000
    tui.distribution.tarball.bytes = 10_000_000
    expect(auditHostDistributionData({
      targetId: "linux-x64", budget: budgetWithTui(), native: nativeReceipt(), tui
    })).toMatchObject({
      ok: true, failures: [],
      observed: { tui: { stagingBytes: 100_000_000, tarballBytes: 10_000_000 } }
    })
  })

  it.each([undefined, NaN, Infinity, -1, 0, 1.5, "100", Number.MAX_SAFE_INTEGER + 1])(
    "rejects invalid artifact measurements %s without requiring a size ceiling", (bytes) => {
      const native = nativeReceipt()
      native.artifact.bytes = bytes
      const tui = tuiReceipt()
      tui.distribution.staging.bytes = bytes
      tui.distribution.tarball.bytes = bytes
      const result = auditHostDistributionData({
        targetId: "linux-x64", budget: budgetWithTui(), native, tui
      })
      expect(result.ok).toBe(false)
      expect(result.failures).toEqual([
        "native executable bytes: observed must be a positive safe integer",
        "TUI staging bytes: observed must be a positive safe integer",
        "TUI tarball bytes: observed must be a positive safe integer"
      ])
    }
  )

  it.each(["unpackedBytes", "asarBytes", "nativeBytes", "credentialBytes"])(
    "rejects invalid Desktop %s measurements", (field) => {
      const desktop = desktopReceipt()
      const native = darwinNativeReceipt()
      const desktopDistribution = distributionReceipt(desktop, native)
      desktop.packaged[field] = 0
      expect(auditHostDistributionData({
        targetId: "darwin-arm64", budget: budget(true), native, desktop, desktopDistribution
      })).toMatchObject({
        ok: false,
        failures: expect.arrayContaining([expect.stringContaining("must be a positive safe integer")])
      })
    }
  )

  it("reports the first-launch target without making one shared-runner sample an SLO", () => {
    const targetMiss = desktopReceipt()
    targetMiss.performance.samples[0].runtime.timingsMs.interactiveTotal = 101
    targetMiss.performance.summary = summarizeDesktopSamples(targetMiss.performance.samples)
    const advised = auditHostDistributionData({
      targetId: "darwin-arm64",
      budget: budget(true),
      native: darwinNativeReceipt(),
      desktop: targetMiss,
      desktopDistribution: distributionReceipt(
        targetMiss,
        darwinNativeReceipt()
      )
    })
    expect(advised).toMatchObject({
      ok: true,
      observed: { desktop: { cold: { interactiveTargetMet: false } } },
      advisories: [
        "Desktop cold interactive total target ms: observed 101, target 100"
      ],
      failures: []
    })

    const hardMiss = desktopReceipt()
    hardMiss.performance.samples[0].runtime.timingsMs.interactiveTotal = 201
    hardMiss.performance.summary = summarizeDesktopSamples(hardMiss.performance.samples)
    const failed = auditHostDistributionData({
      targetId: "darwin-arm64",
      budget: budget(true),
      native: darwinNativeReceipt(),
      desktop: hardMiss,
      desktopDistribution: distributionReceipt(
        hardMiss,
        darwinNativeReceipt()
      )
    })
    expect(failed.ok).toBe(false)
    expect(failed.advisories).toEqual([
      "Desktop cold interactive total target ms: observed 201, target 100"
    ])
    expect(failed.failures).toEqual([
      expect.stringContaining(
        "Desktop cold interactive total hard maximum ms"
      )
    ])
  })

  it("requires the bounded Desktop distribution receipt", () => {
    const result = auditHostDistributionData({
      targetId: "darwin-arm64",
      budget: budget(true),
      native: darwinNativeReceipt(),
      desktop: desktopReceipt()
    })
    expect(result).toMatchObject({
      ok: false,
      failures: ["Desktop distribution receipt is required"]
    })
  })

  it("requires exact packaged Schedule lifecycle evidence", () => {
    const desktop = desktopReceipt()
    desktop.schedule.createProviderRequestCount = 2
    desktop.schedule.sameProfileRestored = false
    const result = auditHostDistributionData({
      targetId: "darwin-arm64",
      budget: budget(true),
      native: darwinNativeReceipt(),
      desktop,
      desktopDistribution: distributionReceipt(desktop, darwinNativeReceipt())
    })
    expect(result.ok).toBe(false)
    expect(result.failures).toEqual(expect.arrayContaining([
      expect.stringContaining("Schedule create Provider request count"),
      expect.stringContaining("Schedule same-profile restore")
    ]))
  })

  it("enforces warm median ceilings independently from the cold sample", () => {
    const desktop = desktopReceipt()
    desktop.performance.samples.slice(1, 4).forEach((sample) => {
      sample.runtime.timingsMs.interactiveTotal = 101
    })
    desktop.performance.summary = summarizeDesktopSamples(desktop.performance.samples)
    const result = auditHostDistributionData({
      targetId: "darwin-arm64",
      budget: budget(true),
      native: darwinNativeReceipt(),
      desktop,
      desktopDistribution: distributionReceipt(desktop, darwinNativeReceipt())
    })
    expect(result.failures).toEqual([
      expect.stringContaining("Desktop warm interactive total median ms")
    ])
  })

  it("retains a hard warm ceiling for one pathological sample", () => {
    const desktop = desktopReceipt()
    desktop.performance.samples[3].runtime.timingsMs.interactiveTotal = 201
    desktop.performance.summary = summarizeDesktopSamples(desktop.performance.samples)
    const result = auditHostDistributionData({
      targetId: "darwin-arm64",
      budget: budget(true),
      native: darwinNativeReceipt(),
      desktop,
      desktopDistribution: distributionReceipt(desktop, darwinNativeReceipt())
    })
    expect(result.failures).toEqual([
      expect.stringContaining(
        "Desktop warm interactive total hard maximum ms"
      )
    ])
  })

  it("uses statistical artifact verification gates without hiding regressions", () => {
    const sustained = desktopReceipt()
    sustained.performance.samples.slice(1, 4).forEach((sample) => {
      sample.runtime.timingsMs.artifactVerification = 101
    })
    sustained.performance.summary = summarizeDesktopSamples(sustained.performance.samples)
    expect(auditHostDistributionData({
      targetId: "darwin-arm64",
      budget: budget(true),
      native: darwinNativeReceipt(),
      desktop: sustained,
      desktopDistribution: distributionReceipt(sustained, darwinNativeReceipt())
    }).failures).toEqual([
      expect.stringContaining(
        "Desktop warm artifact verification median ms"
      )
    ])

    const pathological = desktopReceipt()
    pathological.performance.samples[2].runtime.timingsMs.artifactVerification = 201
    pathological.performance.summary = summarizeDesktopSamples(pathological.performance.samples)
    expect(auditHostDistributionData({
      targetId: "darwin-arm64",
      budget: budget(true),
      native: darwinNativeReceipt(),
      desktop: pathological,
      desktopDistribution: distributionReceipt(
        pathological,
        darwinNativeReceipt()
      )
    }).failures).toEqual([
      expect.stringContaining(
        "Desktop warm artifact verification hard maximum ms"
      )
    ])
  })

  it("bounds asynchronous settlement separately from interactive startup", () => {
    const desktop = desktopReceipt()
    desktop.performance.samples[2].runtime.timingsMs.conversationSettlement = 101
    desktop.performance.summary = summarizeDesktopSamples(desktop.performance.samples)
    const result = auditHostDistributionData({
      targetId: "darwin-arm64",
      budget: budget(true),
      native: darwinNativeReceipt(),
      desktop,
      desktopDistribution: distributionReceipt(desktop, darwinNativeReceipt())
    })
    expect(result.failures).toEqual([
      expect.stringContaining(
        "Desktop warm conversation settlement maximum ms"
      )
    ])
  })

  it("rejects a declared Desktop summary that differs from raw samples", () => {
    const desktop = desktopReceipt()
    desktop.performance.summary.cold.timingsMs.interactiveTotal = 49
    const result = auditHostDistributionData({
      targetId: "darwin-arm64",
      budget: budget(true),
      native: darwinNativeReceipt(),
      desktop,
      desktopDistribution: distributionReceipt(desktop, darwinNativeReceipt())
    })
    expect(result.failures).toEqual([
      "Desktop declared summary does not match raw samples"
    ])
  })

  it("rejects a declared native summary that differs from raw samples", () => {
    const native = nativeReceipt()
    native.summary.total.maximumMs = 49
    const result = auditHostDistributionData({
      targetId: "linux-x64",
      budget: budget(false),
      native
    })
    expect(result.failures).toEqual([
      "native declared summary does not match raw samples"
    ])
  })

  it("retains a hard native ceiling for one pathological sample", () => {
    const native = nativeReceipt()
    native.samples[2].timingsMs.total = 201
    native.summary = summarizeNativeRuntimeSamples(native.samples)
    expect(auditHostDistributionData({
      targetId: "linux-x64",
      budget: budget(false),
      native
    }).failures).toEqual([
      expect.stringContaining("native total hard maximum ms")
    ])
  })

  it("rejects a native receipt whose declared or raw sample count is not five", () => {
    const declaredCount = nativeReceipt()
    declaredCount.sampleCount = 4
    expect(auditHostDistributionData({
      targetId: "linux-x64",
      budget: budget(false),
      native: declaredCount
    }).failures).toEqual([
      "native sample count: observed 4, expected 5"
    ])

    const rawCount = nativeReceipt()
    rawCount.samples.pop()
    rawCount.summary = summarizeNativeRuntimeSamples(rawCount.samples)
    expect(auditHostDistributionData({
      targetId: "linux-x64",
      budget: budget(false),
      native: rawCount
    }).failures).toEqual([
      "native raw sample count: observed 4, expected 5"
    ])
  })
})

function budget(desktop) {
  return {
    kind: "wanex.host-distribution-budget",
    targets: {
      "linux-x64": { native: nativeBudget() },
      "darwin-arm64": {
        native: nativeBudget(),
        ...(desktop ? { desktop: desktopBudget() } : {})
      }
    }
  }
}

function budgetWithTui() {
  const result = budget(false)
  result.targets["linux-x64"].tui = {
    maxStagingFileCount: 10,
    maxTarballFileCount: 10,
    ptyMode: "required"
  }
  return result
}

function nativeBudget() {
  return {
    exactFileCount: 2,
    maxColdImportMedianMs: 100,
    maxColdImportHardMs: 200,
    maxCreateDisposeMedianMs: 100,
    maxCreateDisposeHardMs: 200,
    maxTotalMedianMs: 100,
    maxTotalHardMs: 200,
    maxWallTimeMedianMs: 100,
    maxWallTimeHardMs: 200
  }
}

function desktopBudget() {
  return {
    maxPackageFileCount: 100,
    exactAsarEntryCount: 3,
    exactNativeFileCount: 2,
    exactCredentialFileCount: 2,
    cold: {
      targetInteractiveTotalMs: 100,
      maxInteractiveTotalHardMs: 200,
      maxConversationSettlementMs: 100,
      maxJourneyPreparationMs: 100,
      maxRendererPostSettlementMs: 100
    },
    warm: {
      maxArtifactVerificationMedianMs: 100,
      maxArtifactVerificationHardMs: 200,
      maxHostStartupMedianMs: 100,
      maxHostStartupHardMs: 200,
      maxShutdownMs: 100,
      maxInteractiveTotalMedianMs: 100,
      maxInteractiveTotalHardMs: 200,
      maxConversationSettlementMs: 100,
      maxJourneyPreparationMs: 100,
      maxRendererPostSettlementMs: 100
    }
  }
}

function nativeReceipt() {
  const samples = Array.from({ length: 5 }, (_, index) => ({
    index,
    temperature: "cold",
    targetId: "linux-x64",
    state: "succeeded",
    assistantText: "complete",
    messageCount: 2,
    wallTimeMs: 50,
    timingsMs: {
      coldImport: 50,
      artifactVerification: 50,
      create: 25,
      turn: 50,
      dispose: 25,
      total: 50
    }
  }))
  return {
    kind: "wanex.native-runtime.proof-receipt",
    ok: true,
    pathCase: { spaces: true, nonAscii: true },
    target: { id: "linux-x64" },
    artifact: { bytes: 50, fileCount: 2, verificationMs: 50 },
    sampleCount: 5,
    samples,
    summary: summarizeNativeRuntimeSamples(samples),
    noNodeModulesBesideArtifact: true,
    noOwnedProcessAfterRun: true
  }
}

function desktopReceipt() {
  const samples = Array.from({ length: 5 }, (_, index) => ({
    index,
    temperature: index === 0 ? "cold" : "warm",
    wallTimeMs: 50,
    runtime: {
      timingsMs: Object.fromEntries([
        "processToAppReady",
        "windowInitialization",
        "artifactVerification",
        "credentialResolution",
        "startupPrerequisites",
        "hostStartup",
        "codingComposition",
        "rendererNavigation",
        "rendererInteractive",
        "journeyPreparation",
        "conversationSettlement",
        "rendererPostSettlement",
        "shutdown",
        "interactiveTotal",
        "proofTotal"
      ].map((metric) => [metric, 50])),
      rendererStartupMs: {
        navigationToBootstrap: 50,
        bootstrapToRootCommit: 0,
        rootCommitToSnapshotRequest: 0,
        initialSnapshot: 0,
        snapshotResponseToAssistantSurface: 0,
        assistantSurfaceToInteractivePaint: 0,
        total: 50
      }
    }
  }))
  const receipt = {
    kind: "wanex.desktop.proof-receipt",
    ok: true,
    pathCase: { spaces: true, nonAscii: true },
    packaged: {
      platform: "darwin",
      arch: "arm64",
      unpackedBytes: 50,
      fileCount: 50,
      asarBytes: 50,
      asarEntryCount: 3,
      nativeBytes: 50,
      nativeFileCount: 2,
      credentialBytes: 50,
      credentialFileCount: 2,
      hasApplicationNodeModules: false,
      hasAsarUnpacked: false
    },
    installed: {
      externalToWorkspace: true,
      packageFileCount: 50,
      packageBytes: 50,
      packageShapeVerified: true,
      executedFromInstalledCopy: true
    },
    acceptance: { suite: "integration", mode: "background" },
    immutableResources: { appAsarSha256: "b".repeat(64) },
    sampleCount: 1,
    samples,
    summary: summarizeDesktopSamples(samples),
    realDesktopDocument: true,
    screenshotsNonBlank: true,
    noEpermRename: true,
    noOwnedProcessAfterRun: true,
    schedule: {
      intervalSeconds: 5,
      heldForMs: 12_000,
      crossedDeadlineCount: 2,
      createProviderRequestCount: 1,
      restoreProviderRequestCount: 1,
      nonOverlapVerified: true,
      disabledQuietWindowVerified: true,
      sameProfileRestored: true,
      removed: true
    }
  }
  const performance = { ...receipt, acceptance: { suite: "performance", mode: "interactive" }, sampleCount: 5 }
  delete receipt.summary
  receipt.samples = samples.slice(0, 1)
  return { ...receipt, performance }

}

function distributionReceipt(desktop, native) {
  const targetId = `${desktop.packaged.platform}-${desktop.packaged.arch}`
  return createDesktopDistributionReceipt({
    targetId,
    electron: {
      kind: "wanex.desktop.electron-artifact-receipt",
      electronVersion: "43.2.0",
      target: targetId,
      fileName: `electron-v43.2.0-${targetId}.zip`,
      bytes: 50,
      sha256: "a".repeat(64)
    },
    desktop,
    native, desktopNative: { ...desktop, acceptance: { suite: "native", mode: "interactive", nativeClipboardVerified: true, nativeWindowVerified: true } }
  })
}

function darwinTarget() {
  return {
    id: "darwin-arm64",
    platform: "darwin",
    arch: "arm64",
    rustTarget: "aarch64-apple-darwin"
  }
}

function darwinNativeReceipt() {
  return {
    ...nativeReceipt(),
    target: darwinTarget(),
    host: { platform: "darwin", arch: "arm64" }
  }
}

function tuiReceipt() {
  return {
    kind: "wanex.tui.installed-proof-receipt",
    ok: true,
    distribution: {
      staging: {
        bytes: 50,
        fileCount: 10,
        hasSource: false,
        hasTests: false,
        hasWorkspaceLinks: false,
        hasNodeModules: false
      },
      tarball: {
        bytes: 50,
        fileCount: 10
      }
    },
    host: { platform: "linux", arch: "x64" },
    installed: {
      projectDirOutsideWorkspace: true,
      packageLockChecked: true
    },
    line: {
      mode: "line",
      providerAuthorized: true
    },
    pty: {
      mode: "pty",
      terminalRestored: true
    },
    registryRequests: 3,
    nativeTarget: "linux-x64"
  }
}

function auditHostDistributionData(request) {
  return auditData({ ...request, ...(request.desktop ? { desktopPerformance: request.desktop.performance } : {}) })
}
