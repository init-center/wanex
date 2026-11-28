#!/usr/bin/env node
import { dirname } from "node:path"
import { fileURLToPath } from "node:url"
import { runProcessStep } from "./process-step.mjs"

const workspaceRoot = dirname(dirname(fileURLToPath(import.meta.url)))

if (import.meta.main) {
  const options = parseDistributionPreflightArgs(process.argv.slice(2))
  await runDistributionPreflight(options)
  const desktopHost = process.platform === "darwin" || process.platform === "win32" || process.platform === "linux"
  console.log(
    desktopHost && !options.interactive
      ? "\nwanex distribution preflight passed (background mode; pass -- --interactive on a dedicated desktop session for native/performance proofs and host distribution audit)"
      : "\nwanex distribution preflight passed"
  )
}

export function parseDistributionPreflightArgs(args) {
  let interactive = false
  for (const arg of args) {
    if (arg === "--") continue
    if (arg === "--interactive") {
      interactive = true
      continue
    }
    throw new Error(`unknown distribution preflight argument: ${String(arg)}`)
  }
  return { interactive }
}

export function createDistributionPreflightSteps(options = {}) {
  const platform = options.platform ?? process.platform
  const arch = options.arch ?? process.arch
  const interactive = options.interactive === true
  const targetId = `${platform}-${arch}`
  const desktopHost = platform === "darwin" || platform === "win32" || platform === "linux"
  const tuiProof = platform === "linux"
    ? {
        name: "Installed TUI distribution proof",
        command: "node",
        args: [
          "scripts/run-linux-keyring-session.mjs",
          "pnpm",
          "proof:tui",
          "--",
          "--native-artifact-dir",
          "target/distribution/native"
        ]
      }
    : {
        name: "Installed TUI distribution proof",
        command: "pnpm",
        args: [
          "proof:tui",
          "--",
          "--native-artifact-dir",
          "target/distribution/native"
        ]
      }
  const steps = [
    {
      name: "Git diff check",
      command: "git",
      args: ["diff", "--check"]
    },
    {
      name: "Staged diff check",
      command: "git",
      args: ["diff", "--cached", "--check"]
    },
    {
      name: "JavaScript dependency audit",
      command: "pnpm",
      args: ["security:js"]
    },
    {
      name: "Distribution preflight tests",
      command: "pnpm",
      args: ["test:preflight-distribution"]
    },
    {
      name: "Server type check",
      command: "pnpm",
      args: ["--filter", "@wanex/server", "check"]
    },
    {
      name: "TUI type check",
      command: "pnpm",
      args: ["--filter", "@wanex/tui", "check"]
    },
    {
      name: "Desktop type check",
      command: "pnpm",
      args: ["check:desktop"]
    },
    {
      name: "Current Desktop ASAR",
      command: "node",
      args: ["apps/desktop/scripts/preflight.mjs"]
    },
    {
      name: "TUI package distribution",
      command: "pnpm",
      args: ["--filter", "@wanex/tui", "exec", "vp", "test", "run", "test/distribution.test.mjs", "--maxWorkers=1"]
    },
    {
      name: "System Service binary",
      command: "cargo",
      args: ["build", "-p", "wanex-system-service"]
    },
    {
      name: "Server process lifecycle",
      command: "pnpm",
      args: [
        "exec",
        "vp", "test",
        "run",
        "apps/server/test/process-config.test.ts",
        "scripts/build-server-distribution.test.mjs",
        "--no-file-parallelism",
        "--maxWorkers=1"
      ]
    },
    {
      name: "Server distribution proof contract",
      command: "pnpm",
      args: ["test:server-distribution-proof"]
    },
    {
      name: "Server distribution proof",
      command: "pnpm",
      args: ["proof:server-distribution", "--", "--target", targetId]
    },
    {
      name: "TUI distribution contracts",
      command: "pnpm",
      args: ["test:tui-script"]
    }
  ]
  if (desktopHost) {
    steps.push(
      {
        name: "Electron artifact preparation",
        command: "pnpm",
        args: ["--filter", "@wanex/desktop", "prepare:electron"]
      },
      {
        name: "Installed Desktop proof",
        command: "pnpm",
        args: ["proof:desktop"]
      }
    )
    if (interactive) {
      steps.push(
        {
          name: "Installed Desktop native interaction proof",
          command: "pnpm",
          args: ["proof:desktop", "--", "--suite", "native", "--interactive"]
        },
        {
          name: "Installed Desktop performance proof",
          command: "pnpm",
          args: ["proof:desktop", "--", "--suite", "performance", "--interactive"]
        }
      )
    }
  }
  steps.push({
    name: "Native Runtime proof",
    command: "pnpm",
    args: ["proof:native-runtime", "--", "--artifact-dir", "target/distribution/native"]
  })
  steps.push(tuiProof)
  if (desktopHost && interactive) {
    steps.push({
      name: "Desktop distribution receipt",
      command: "pnpm",
      args: ["proof:desktop-distribution", "--", "--target", targetId]
    })
  }
  steps.push({
    name: "Desktop distribution contracts",
    command: "pnpm",
    args: [
      "exec",
      "vp", "test",
      "run",
      "apps/desktop/test/packaging-policy.test.mjs",
      "apps/desktop/test/distribute.test.mjs",
      "apps/desktop/test/bundle-preflight.test.mjs",
      "apps/desktop/test/startup.test.ts",
      "scripts/desktop-distribution-receipt.test.mjs",
      "scripts/audit-host-distribution.test.mjs",
      "--no-file-parallelism",
      "--maxWorkers=1"
    ]
  })
  if (!desktopHost || interactive) {
    const auditArgs = ["audit:host-distribution", "--", "--target", targetId]
    if (desktopHost) {
      auditArgs.push(
        "--tui-receipt",
        "target/distribution/tui/installed-proof.json",
        "--desktop-distribution-receipt",
        "target/distribution/desktop/desktop-distribution-receipt.json"
      )
    } else {
      auditArgs.push("--tui-receipt", "target/distribution/tui/installed-proof.json")
    }
    steps.push({
      name: "Host distribution audit",
      command: "pnpm",
      args: auditArgs
    })
  }
  return steps
}

export async function runDistributionPreflight(options = {}) {
  const steps = createDistributionPreflightSteps(options)
  for (const step of steps) {
    await runProcessStep(step, {
      cwd: options.cwd ?? workspaceRoot,
      env: options.env ?? process.env
    })
  }
}
