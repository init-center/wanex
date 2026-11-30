import { parseSync } from "vite-plus"
import { walkEstree } from "./estree.mjs"

const CHILD_PROCESS_MODULES = new Set(["child_process", "node:child_process"])
const FILESYSTEM_MODULES = new Set([
  "fs",
  "fs/promises",
  "node:fs",
  "node:fs/promises"
])

const childProcessOwners = new Set([
  "apps/assistant-host/src/cli/open.ts",
  // Reviewed Desktop Host user-triggered OS utilities (shell: false, never model-controlled).
  "apps/desktop/src/quick-ask/capture.ts",
  "apps/desktop/src/workbench/explorer.ts",
  "packages/eval-harness/src/distribution-audit.ts",
  "packages/eval-harness/src/workspace/task-conflict-scenario.ts",
  "packages/runtime/src/execution/native-managed-process.ts",
  "packages/runtime/src/execution/native-process.ts",
  "packages/runtime/src/execution/native-supervisor.ts",
  "packages/runtime/src/execution/process-tree.ts",
  "packages/storage/src/transport-local-command.ts",
  "packages/storage/src/transport-local-persistent.ts",
  "packages/storage/src/transport-process-tree.ts",
  "packages/storage/src/transport-types.ts"
])

const nativeEnvironmentCompositionOwners = new Set([
  "apps/assistant-host/src/application/assistant.ts",
  "apps/assistant-host/src/mcp/composition.ts",
  "apps/assistant-host/src/workspace/controller.ts",
  "apps/desktop/src/execution.ts",
  "packages/eval-harness/src/assistant/declarative-input-scenario.ts",
  "packages/eval-harness/src/assistant/plugin-action-scenario.ts",
  "packages/eval-harness/src/workspace/controlled-tools-scenario.ts",
  "packages/eval-harness/src/workspace/execution.ts",
  "packages/eval-harness/src/workspace/task-conflict-scenario.ts"
])

const ambientEnvironmentOwners = new Set([
  "apps/assistant-host/src/cli/main.ts",
  "apps/assistant-host/src/dev/main.ts",
  "apps/cli/src/index.ts",
  "apps/desktop/src/main.ts",
  "apps/server/src/cli/main.ts",
  "apps/tui/src/cli/main.ts",
  "packages/app/src/main.ts",
  "packages/eval-harness/src/cli.ts",
  "packages/runtime/src/bootstrap/artifacts.ts",
  "packages/runtime/src/execution/native-environment.ts",
  "packages/runtime/src/execution/native-supervisor.ts",
  "packages/runtime/src/execution/process-tree.ts",
  "packages/runtime/src/secrets/providers.ts"
])

export function findExecutionBoundaryViolations(sources) {
  const violations = []
  for (const source of sources) {
    const path = normalizePath(source.path)
    const facts = inspectSource(path, source.text)
    if (
      facts.modules.some((module) => CHILD_PROCESS_MODULES.has(module)) &&
      !childProcessOwners.has(path)
    ) {
      violations.push(violation(
        "unowned-child-process",
        path,
        "direct child-process ownership belongs only to Runtime Native, Storage local transport, or an explicitly reviewed Host control-plane entry"
      ))
    }
    if (
      isTaskExecutionSource(path) &&
      facts.modules.some((module) => FILESYSTEM_MODULES.has(module))
    ) {
      violations.push(violation(
        "direct-task-filesystem",
        path,
        "task and Plugin action execution must use an admitted ExecutionScope filesystem port"
      ))
    }
    if (
      facts.constructsNativeEnvironment &&
      !nativeEnvironmentCompositionOwners.has(path)
    ) {
      violations.push(violation(
        "unowned-native-environment-construction",
        path,
        "NativeExecutionEnvironment construction belongs only to an explicitly reviewed trusted composition root"
      ))
    }
    if (facts.readsAmbientEnvironment && !ambientEnvironmentOwners.has(path)) {
      violations.push(violation(
        "unowned-ambient-environment",
        path,
        "ambient environment access belongs only to executable/bootstrap roots, Native launch review, or EnvSecretProvider"
      ))
    }
  }
  return violations.sort(
    (left, right) => left.path.localeCompare(right.path) ||
      left.code.localeCompare(right.code)
  )
}

function inspectSource(path, text) {
  const { program } = parseSync(path, text)
  const modules = []
  const nativeEnvironmentNames = new Set(["NativeExecutionEnvironment"])
  let constructsNativeEnvironment = false
  let readsAmbientEnvironment = false

  walkEstree(program, (node) => {
    const module = moduleSpecifier(node)
    if (module !== undefined) modules.push(module)

    if (
      node.type === "ImportDeclaration" &&
      stringLiteralText(node.source) === "@wanex/runtime/execution"
    ) {
      for (const specifier of node.specifiers ?? []) {
        if (
          specifier.type === "ImportSpecifier" &&
          importedName(specifier.imported) === "NativeExecutionEnvironment"
        ) {
          nativeEnvironmentNames.add(specifier.local.name)
        }
      }
    }
    if (
      node.type === "NewExpression" &&
      node.callee?.type === "Identifier" &&
      nativeEnvironmentNames.has(node.callee.name)
    ) {
      constructsNativeEnvironment = true
    }
    if (isProcessEnvAccess(node) || importsProcessEnv(node) || destructuresProcessEnv(node)) {
      readsAmbientEnvironment = true
    }
  })
  return {
    modules,
    constructsNativeEnvironment,
    readsAmbientEnvironment
  }
}

function moduleSpecifier(node) {
  if (
    node.type === "ImportDeclaration" ||
    node.type === "ExportNamedDeclaration" ||
    node.type === "ExportAllDeclaration"
  ) {
    return stringLiteralText(node.source)
  }
  if (
    node.type === "TSImportEqualsDeclaration" &&
    node.moduleReference?.type === "TSExternalModuleReference"
  ) {
    return stringLiteralText(node.moduleReference.expression)
  }
  if (node.type === "ImportExpression") {
    return stringLiteralText(node.source)
  }
  if (
    node.type === "CallExpression" &&
    node.callee?.type === "Identifier" &&
    node.callee.name === "require" &&
    node.arguments?.length === 1
  ) {
    return stringLiteralText(node.arguments[0])
  }
  return undefined
}

function stringLiteralText(node) {
  if (node === null || node === undefined) return undefined
  if (node.type === "Literal" && typeof node.value === "string") {
    return node.value
  }
  if (
    node.type === "TemplateLiteral" &&
    node.expressions?.length === 0 &&
    node.quasis?.length === 1
  ) {
    return node.quasis[0].value?.cooked ?? node.quasis[0].value?.raw
  }
  return undefined
}

function importedName(node) {
  if (node?.type === "Identifier") return node.name
  return stringLiteralText(node)
}

function isProcessEnvAccess(node) {
  if (
    node.type !== "MemberExpression" ||
    node.object?.type !== "Identifier" ||
    node.object.name !== "process"
  ) {
    return false
  }
  if (!node.computed) {
    return node.property?.type === "Identifier" && node.property.name === "env"
  }
  return stringLiteralText(node.property) === "env"
}

function importsProcessEnv(node) {
  if (
    node.type !== "ImportDeclaration" ||
    !["node:process", "process"].includes(stringLiteralText(node.source))
  ) {
    return false
  }
  return (node.specifiers ?? []).some(
    (specifier) =>
      specifier.type === "ImportSpecifier" &&
      importedName(specifier.imported) === "env"
  )
}

function destructuresProcessEnv(node) {
  return node.type === "VariableDeclarator" &&
    node.id?.type === "ObjectPattern" &&
    node.init?.type === "Identifier" &&
    node.init.name === "process" &&
    (node.id.properties ?? []).some(
      (property) =>
        property.type === "Property" &&
        (
          (!property.computed && property.key?.type === "Identifier" && property.key.name === "env") ||
          stringLiteralText(property.key) === "env"
        )
    )
}

function isTaskExecutionSource(path) {
  return /^(?:packages\/workspace\/src\/(?:tasks|tools|transaction)\/|packages\/plugin\/src\/(?:action-|subprocess)|apps\/assistant-host\/src\/workspace\/(?:tools|context)\.ts$|apps\/assistant-plugin-host\/src\/)/u.test(path)
}

function normalizePath(path) {
  return path.replaceAll("\\", "/")
}

function violation(code, path, message) {
  return { code, path, message }
}
