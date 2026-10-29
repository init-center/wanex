import { mkdtemp, readFile, rm } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { afterEach, describe, expect, it } from "vite-plus/test"
import {
  installedTuiTeamAgentSetupReadySteps,
  installedTuiTeamComposerReadySteps,
  installedTuiProviderJourneySteps,
  installedTuiTeamJourneySteps,
  installedTuiFinalRemovalJourneySteps,
  installedTuiPtyJourneyIds,
  parseTuiProofArgs,
  writeInstalledTuiProofReceipt
} from "./prove-tui-distribution.mjs"
import { distributionRoot } from "../apps/tui/scripts/distribution.mjs"

const testReceiptPath = join(distributionRoot, "test-installed-proof.json")
const tempDirs = []

afterEach(async () => {
  await rm(testReceiptPath, { force: true })
  while (tempDirs.length > 0) {
    await rm(tempDirs.pop(), { recursive: true, force: true })
  }
})

describe("installed TUI proof receipt", () => {
  it.each([
    ["1", "A"],
    ["2", "B"]
  ])("selects the secondary model in provider order %s without entering image settings", (choice, direction) => {
    const steps = installedTuiProviderJourneySteps(choice)
    const picker = steps.indexOf('expect -exact "Models"')
    expect(steps.slice(picker, picker + 4)).toEqual([
      'expect -exact "Models"',
      `send -- "\\033\\[${direction}"`,
      'send -- "\\r"',
      'expect -exact "Model selected | installed-secondary-model"'
    ])
  })

  it("rejects a provider position outside the proof's two-provider fixture", () => {
    expect(() => installedTuiProviderJourneySteps("3")).toThrow("exactly two")
  })

  it("waits for semantic Team interaction readiness and stable agent identity", () => {
    expect(installedTuiTeamAgentSetupReadySteps()).toEqual([
      "expect -re {(?:Send|One coordinated response) \\|[^\\r\\n]*Enter send}",
      "send -- \"\\033OR\"",
      "expect -exact \"Group details\"",
      "send -- \"\\r\"",
      "expect -exact $secondary_prompt",
      "send -- \"\\r\"",
      "expect -exact \"Agent added\"",
      "expect -exact \"Group details\"",
      "expect -exact \"Installed reviewer | Active\""
    ])
  })

  it("uses an unambiguous Escape and draft echo to prove Team composer readiness", () => {
    expect(installedTuiTeamComposerReadySteps()).toEqual([
      "expect -re {(?:Send|One coordinated response|Active agents may respond) \\|[^\\r\\n]*Enter send}",
      "send -- \"\\033\\\[27u\"",
      "send -- \"$team_prompt\"",
      "expect -exact $team_prompt",
      "send -- \"\\r\""
    ])
  })

  it("isolates persisted Provider, Team, and final-removal PTY journeys", () => {
    expect(installedTuiPtyJourneyIds()).toEqual([
      "provider-lifecycle",
      "team",
      "final-provider-removal"
    ])
    const provider = installedTuiProviderJourneySteps("2")
    expect(provider[0]).toBe('expect -exact "Wanex Provider Setup"')
    expect(provider).toContain('expect -exact "Provider added."')
    expect(provider).toContain('expect -exact "Credential rotated."')
    expect(provider).toContain('expect -exact "Model ID updated."')
    expect(provider).toContain(
      'expect -exact "Provider removed. Active model: "'
    )
    expect(provider).toContain('expect -exact $fallback_reply')
    expect(provider.at(-1)).toBe("exit [lindex $status 3]")

    const team = installedTuiTeamJourneySteps()
    expect(team[0]).toBe('expect -exact "Ready | installed-assistant-tui-model"')
    expect(team).toContain('expect -exact "Group created"')
    expect(team).toContain('expect -exact "Choose group members"')
    expect(team).toContain('expect -exact "Coordinator replied"')
    expect(team).toContain('expect -exact $fallback_prompt')
    expect(team.at(-1)).toBe("exit [lindex $status 3]")

    const removal = installedTuiFinalRemovalJourneySteps()
    expect(removal[0]).toBe('expect -exact "Ready | installed-assistant-tui-model"')
    expect(removal).toContain(
      'expect -exact "No configured conversation Provider remains."'
    )
    expect(removal).toContain('expect -exact "Select a model provider"')
    expect(removal.at(-1)).toBe("exit [lindex $status 3]")
  })

  it("accepts an explicit staged native artifact directory", () => {
    expect(parseTuiProofArgs([
      "--",
      "--native-artifact-dir",
      "target/distribution/native"
    ])).toEqual({
      nativeArtifactDir: join(
        process.cwd(),
        "target/distribution/native"
      )
    })
  })

  it("rejects unknown proof arguments", () => {
    expect(() => parseTuiProofArgs(["--unknown"])).toThrow(
      "unknown TUI proof argument"
    )
  })

  it("writes a standalone JSON receipt for distribution audits", async () => {
    const receipt = {
      kind: "wanex.tui.installed-proof-receipt",
      ok: true,
      host: { platform: "darwin", arch: "arm64" }
    }
    await expect(
      writeInstalledTuiProofReceipt(receipt, testReceiptPath)
    ).resolves.toBe(
      testReceiptPath
    )
    await expect(readFile(testReceiptPath, "utf8")).resolves.toBe(
      `${JSON.stringify(receipt, null, 2)}\n`
    )
  })

  it("creates a missing receipt directory on a clean runner", async () => {
    const root = await mkdtemp(join(tmpdir(), "wanex-tui-proof-"))
    tempDirs.push(root)
    const outputPath = join(root, "missing", "nested", "installed-proof.json")
    const receipt = {
      kind: "wanex.tui.installed-proof-receipt",
      ok: true
    }

    await expect(
      writeInstalledTuiProofReceipt(receipt, outputPath)
    ).resolves.toBe(outputPath)
    await expect(readFile(outputPath, "utf8")).resolves.toBe(
      `${JSON.stringify(receipt, null, 2)}\n`
    )
  })
})
