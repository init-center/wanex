#!/usr/bin/env node
import { fileURLToPath } from "node:url"
import { dirname } from "node:path"
import { runProcessStep } from "./process-step.mjs"

const rootDir = dirname(dirname(fileURLToPath(import.meta.url)))
const VALID_SUITES = new Set([
  "all",
  "source",
  "artifacts",
  "static",
  "audits",
  "typecheck",
  "rust",
  "runtime-tests",
  "host-tests",
  "package-tests",
  "artifacts-desktop",
  "artifacts-sdk",
  "artifacts-tui"
])

if (import.meta.main) {
  const suite = parseVerifyArgs(process.argv.slice(2))
  await runVerify(suite)
  console.log(suite === "all"
    ? "\nwanex verify passed"
    : `\nwanex verify ${suite} suite passed (partial verification)`)
}

export function parseVerifyArgs(args) {
  if (args.length === 0) return "all"
  if (args.length === 2 && args[0] === "--suite") return requireSuite(args[1])
  throw new Error(
    `invalid verify arguments: ${args.join(" ")}; use --suite ${[...VALID_SUITES].join("|")}`
  )
}

export function createVerifySteps(suite = "all") {
  requireSuite(suite)
  if (suite === "all") return [...createSourceSteps(), ...createArtifactSteps()]
  if (suite === "source") return createSourceSteps()
  if (suite === "artifacts") return createArtifactSteps()
  if (suite === "static") return createStaticSteps()
  if (suite === "audits") return createAuditSteps()
  if (suite === "typecheck") return [createTypecheckStep()]
  if (suite === "rust") return createRustSteps()
  if (suite === "artifacts-desktop") return createArtifactDesktopSteps()
  if (suite === "artifacts-sdk") return createArtifactSdkSteps()
  if (suite === "artifacts-tui") return createArtifactTuiSteps()
  if (suite === "runtime-tests") {
    return [
      {
        name: "Runtime package tests",
        command: "node",
        args: ["./scripts/test.mjs", "--shard", "runtime"]
      }
    ]
  }
  if (suite === "host-tests") {
    return [
      {
        name: "Assistant Host package tests",
        command: "node",
        args: ["./scripts/test.mjs", "--shard", "assistant-host"]
      }
    ]
  }
  return [
    {
      name: "Remaining package tests",
      command: "node",
      args: ["./scripts/test.mjs", "--shard", "packages"]
    },
    ...createPostPackageTestScriptSteps(),
    createEvalSmokeStep()
  ]
}

function createSourceSteps() {
  return [
    ...createStaticSteps(),
    {
      name: "TypeScript package tests",
      command: "pnpm",
      args: ["test"]
    },
    ...createPostPackageTestScriptSteps(),
    ...createRustSteps(),
    createEvalSmokeStep()
  ]
}

function createStaticSteps() {
  return [...createAuditSteps(), createTypecheckStep()]
}

function createAuditSteps() {
  return [
    {
      name: "Toolchain doctor",
      command: "pnpm",
      args: ["doctor:toolchain"]
    },
    {
      name: "Toolchain doctor tests",
      command: "pnpm",
      args: ["test:toolchain-doctor"]
    },
    {
      name: "CSS Module pipeline tests",
      command: "pnpm",
      args: ["test:styles"]
    },
    {
      name: "Test runner tests",
      command: "pnpm",
      args: ["test:runner"]
    },
    {
      name: "Verify script tests",
      command: "pnpm",
      args: ["test:verify-script"]
    },
    {
      name: "Distribution preflight tests",
      command: "pnpm",
      args: ["test:preflight-distribution"]
    },
    {
      name: "Public contract audit tests",
      command: "pnpm",
      args: ["test:public-contract-audit"]
    },
    {
      name: "Workspace hygiene audit tests",
      command: "pnpm",
      args: ["test:workspace-hygiene-audit"]
    },
    {
      name: "Package packlist audit tests",
      command: "pnpm",
      args: ["test:package-packlist-audit"]
    },
    {
      name: "Distribution footprint audit tests",
      command: "pnpm",
      args: ["test:distribution-footprint-audit"]
    },
    {
      name: "Package governance audit tests",
      command: "pnpm",
      args: ["test:package-governance-audit"]
    },
    {
      name: "Facade footprint audit tests",
      command: "pnpm",
      args: ["test:facade-footprint-audit"]
    },
    {
      name: "Execution boundary audit tests",
      command: "pnpm",
      args: ["test:execution-boundary-audit"]
    },
    {
      name: "SDK distribution tests",
      command: "pnpm",
      args: ["test:sdk-distribution"]
    },
    {
      name: "Storage RPC ownership audit tests",
      command: "pnpm",
      args: ["test:storage-rpc-ownership-audit"]
    },
    {
      name: "Storage RPC schema tests",
      command: "pnpm",
      args: ["test:storage-rpc-schema"]
    },
    {
      name: "Storage RPC schema migration policy tests",
      command: "pnpm",
      args: ["test:storage-rpc-schema-migration-policy"]
    },
    {
      name: "Workspace hygiene audit",
      command: "pnpm",
      args: ["audit:workspace-hygiene"]
    },
    {
      name: "Public contract audit",
      command: "pnpm",
      args: ["audit:public-contracts"]
    },
    {
      name: "Package governance audit",
      command: "pnpm",
      args: ["audit:package-governance"]
    },
    {
      name: "Storage RPC ownership audit",
      command: "pnpm",
      args: ["audit:storage-rpc-ownership"]
    },
    {
      name: "Storage static boundary audit",
      command: "pnpm",
      args: ["audit:storage-boundary"]
    },
    {
      name: "Execution boundary audit",
      command: "pnpm",
      args: ["audit:execution-boundaries"]
    },
    {
      name: "Storage RPC generation audit",
      command: "pnpm",
      args: ["audit:storage-rpc-generation"]
    },
    {
      name: "Structure audit",
      command: "pnpm",
      args: ["audit:structure"]
    },
    {
      name: "Distribution audit",
      command: "pnpm",
      args: ["audit:distribution"]
    },
    {
      name: "Distribution graph audit",
      command: "node",
      args: ["./scripts/audit-distribution-graph.mjs", "--enforce"]
    },
    {
      name: "Distribution footprint audit",
      command: "node",
      args: ["./scripts/audit-distribution-footprint.mjs", "--enforce"]
    },
    {
      name: "Facade static footprint audit",
      command: "pnpm",
      args: ["audit:facade-footprint"]
    },
    {
      name: "Package packlist audit",
      command: "pnpm",
      args: ["audit:package-packlist"]
    }
  ]
}

function createTypecheckStep() {
  return {
    name: "TypeScript package checks",
    command: "pnpm",
    args: ["check"]
  }
}

function createPostPackageTestScriptSteps() {
  return [
    {
      name: "Native artifact staging tests",
      command: "pnpm",
      args: ["test:native-artifact"]
    },
    {
      name: "Native Runtime proof tests",
      command: "pnpm",
      args: ["test:native-runtime-proof"]
    },
    {
      name: "Host distribution budget tests",
      command: "pnpm",
      args: ["test:host-distribution-budget"]
    },
    {
      name: "Desktop distribution receipt tests",
      command: "pnpm",
      args: ["test:desktop-distribution-receipt"]
    },
    {
      name: "Assistant Host smoke script tests",
      command: "pnpm",
      args: ["test:assistant-host-smoke-script"]
    },
    {
      name: "TUI demo script tests",
      command: "pnpm",
      args: ["test:tui-script"]
    }
  ]
}

function createRustSteps() {
  return [
    {
      name: "Rust formatting",
      command: "cargo",
      args: ["fmt", "--", "--check"]
    },
    {
      name: "Rust tests",
      command: "cargo",
      args: ["test"]
    },
    {
      name: "Rust clippy",
      command: "cargo",
      args: ["clippy", "--all-targets", "--", "-D", "warnings"]
    }
  ]
}

function createEvalSmokeStep() {
  return {
    name: "Eval harness CLI smoke",
    command: "node",
    args: ["./scripts/run-eval-harness.mjs"]
  }
}

function createArtifactSteps() {
  return [
    ...createArtifactDesktopSteps(),
    {
      name: "Compiled SDK release proof",
      command: "pnpm",
      args: ["release:sdk"]
    },
    {
      name: "Packed SDK runtime consumer proofs",
      command: "pnpm",
      args: ["proof:sdk-consumers"]
    },
    ...createArtifactTuiSteps(),
    {
      name: "Compiled SDK determinism audit",
      command: "pnpm",
      args: ["audit:sdk-determinism"]
    }
  ]
}

function createArtifactDesktopSteps() {
  return [
    {
      name: "Desktop packaged Server workspace acceptance",
      command: "pnpm",
      args: ["--filter", "@wanex/desktop", "test:installed"]
    }
  ]
}

function createArtifactSdkSteps() {
  return [
    {
      name: "Compiled SDK release proof",
      command: "pnpm",
      args: ["release:sdk"]
    },
    {
      name: "Packed SDK runtime consumer proofs",
      command: "pnpm",
      args: ["proof:sdk-consumers"]
    },
    {
      name: "Compiled SDK determinism audit",
      command: "pnpm",
      args: ["audit:sdk-determinism"]
    }
  ]
}

function createArtifactTuiSteps() {
  return [
    {
      name: "Installed TUI proof",
      command: "pnpm",
      args: ["proof:tui"]
    }
  ]
}

function requireSuite(suite) {
  if (!VALID_SUITES.has(suite)) {
    throw new Error(`unknown verify suite: ${String(suite)}`)
  }
  return suite
}

export async function runVerify(suite = "all") {
  for (const step of createVerifySteps(suite)) {
    await runProcessStep(step, { cwd: rootDir })
  }
}
