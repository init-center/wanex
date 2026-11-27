import { mkdtemp, readFile, rm } from "node:fs/promises"
import { existsSync } from "node:fs"
import { spawnSync } from "node:child_process"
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
  installedTuiCompletedReplyWait,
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
      'await_observed [list "Agent added" "Group details" "Installed reviewer | Active"]'
    ])
  })

  it("uses an unambiguous Escape and draft echo to prove Team composer readiness", () => {
    expect(installedTuiTeamComposerReadySteps()).toEqual([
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
      'expect -exact "Provider removed. Select a model."'
    )
    expect(provider).toContain('await_completed_reply $fallback_reply')
    expect(provider.at(-1)).toBe("exit [lindex $status 3]")

    const team = installedTuiTeamJourneySteps()
    expect(team[0]).toBe('expect -exact "Ready | installed-assistant-tui-model"')
    expect(team).toContain('await_observed [list "Group created" $team_title]')
    expect(team).toContain('expect -exact "Choose group members"')
    expect(team).toContain('await_observed [list "Coordinator replied" $team_reply]')
    expect(team).toContain('await_observed [list "Conversation selected" $fallback_prompt]')
    expect(team.at(-1)).toBe("exit [lindex $status 3]")

    const removal = installedTuiFinalRemovalJourneySteps()
    expect(removal[0]).toBe('expect -exact "Ready | installed-assistant-tui-model"')
    expect(removal).toContain(
      'expect -exact "Provider removed. Select a model."'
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

describe.runIf(existsSync("/usr/bin/expect"))("actual completed-reply Expect matching", () => {
  function observe(output, command, accepted) {
    const result = spawnSync("/usr/bin/expect", [], {
      input: [
        "set timeout 1",
        "log_user 0",
        installedTuiCompletedReplyWait(),
        `spawn -noecho /usr/bin/printf %s {${output}}`,
        `if {[catch {${command}} problem]} { puts stderr $problem; exit 1 }`,
        'puts "ACCEPTED"'
      ].join("\n"),
      encoding: "utf8",
      timeout: 5_000
    })
    expect(result.error).toBeUndefined()
    expect(result.status).toBe(accepted ? 0 : 1)
    expect(result.stdout.includes("ACCEPTED")).toBe(accepted)
    if (!accepted) expect(result.stderr).toContain("without required content")
  }
  it.each([
    ["Wanex | completed\nEXACT_REPLY\nSend | F7 regenerate | Enter submit", true],
    ["EXACT_REPLY\nWanex | completed\nSend | F7 regenerate | Enter submit", true],
    ["Working | Ctrl+G guide\nSend | F7 regenerate | Enter submit\nWanex | completed\nEXACT_REPLY", true],
    ["Send | F7 regenerate | Enter submit\nWorking | Ctrl+G guide\nWanex | completed\nEXACT_REPLY", false],
    ["Wanex | completed\nWRONG_REPLY\nSend | F7 regenerate | Enter submit", false],
    ["Wanex | completed\nEXACT_REPLY", false],
    ["Send | F7 regenerate | Enter submit\nWanex | completed\nEXACT_REPLY", false],
    ["EXACT_REPLY", false]
  ])("requires both body and terminal status in %j", (output, accepted) => {
    observe(output, "await_completed_reply EXACT_REPLY", accepted)
  })
  it.each([
    ["Installed coordination\nGroup created", true],
    ["Group created\nInstalled coordination", true],
    ["Installed coordination", false]
  ])("requires group identity and creation status in %j", (output, accepted) => {
    observe(output, 'await_observed [list "Group created" "Installed coordination"]', accepted)
  })
  it.each([
    ["Coordinator updated\nGroup details\nUp/Down choose | Enter confirm | Esc cancel", true],
    ["Working | busy\nCoordinator updated\nGroup details\nUp/Down choose | Enter confirm | Esc cancel", false],
    ["Working | busy\nCoordinator updated\nGroup details\nUp/Down choose | Enter confirm | Esc cancel\nSend | Enter send", true]
  ])("waits for Enter send after Coordinator updated only if Working painted in %j", (output, accepted) => {
    observe(output, 'await_observed [list "Coordinator updated" "Group details" "Up/Down choose | Enter confirm | Esc cancel"] "" "Enter send" "Working |"', accepted)
  })
})
