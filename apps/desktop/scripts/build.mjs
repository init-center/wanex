#!/usr/bin/env node
import { buildTerminalFrame } from "./terminal-frame.mjs";
import { stageTerminalArtifact, verifyTerminalArtifact } from "./terminal-artifact.mjs";
import { createHash } from "node:crypto"
import { execFile } from "node:child_process"
import { createRequire } from "node:module"
import {
  cp,
  mkdir,
  readFile,
  readdir,
  realpath,
  rm,
  stat,
  writeFile
} from "node:fs/promises"
import { dirname, join, relative, resolve } from "node:path"
import { fileURLToPath } from "node:url"
import { promisify } from "node:util"
import { extractFile, listPackage } from "@electron/asar"
import { packager } from "@electron/packager"
import { buildNode } from "../../../scripts/toolchain/node-build.mjs"
import { buildBrowser } from "../../../scripts/toolchain/browser-build.mjs"
import { resolvePackageBinary } from "../../../scripts/process-step.mjs"
import { browserLicenseNotices } from "../../../scripts/browser-license-notices.mjs"
import {
  electronVersion,
  electronZipDir,
  resolvePreparedElectronZipPath
} from "./electron-artifact.mjs"
import { resolveDesktopSigningConfig } from "./signing.mjs"

export const packageRoot = dirname(dirname(fileURLToPath(import.meta.url)))
export const workspaceRoot = dirname(dirname(packageRoot))
export const distributionRoot = join(
  workspaceRoot,
  "target/distribution/desktop"
)
export const stagingDir = join(distributionRoot, "staging-app")
export const packageOutputDir = join(distributionRoot, "packaged")
export const nativeArtifactDir = join(
  workspaceRoot,
  "target/distribution/native"
)
export const credentialArtifactDir = join(distributionRoot, "credentials")
export const rendererBuildDir = join(distributionRoot, "renderer")
export const DESKTOP_ASAR_IGNORE = /^\/terminal(?:\/|$)/
const execFileAsync = promisify(execFile)
if (import.meta.main) {
  const options = parseArgs(process.argv.slice(2))
  const receipt = options.package
    ? await packageDesktop()
    : await buildDesktop()
  process.stdout.write(`${JSON.stringify(receipt, null, 2)}\n`)
}

export function normalizeDesktopReleaseVersion(value = "0.0.0") {
  if (
    typeof value !== "string" ||
    !/^[0-9]+\.[0-9]+\.[0-9]+(?:-[0-9A-Za-z.-]+)?$/.test(value)
  ) {
    throw new Error(`invalid Desktop release version: ${String(value)}`)
  }
  return value
}

export async function buildDesktop(options = {}) {
  const appVersion = normalizeDesktopReleaseVersion(options.appVersion ?? "0.0.0")
  const includeAcceptance = options.includeAcceptance === true
  const terminalTarget = {
    ...(options.platform === undefined ? {} : { platform: options.platform }),
    ...(options.arch === undefined ? {} : { arch: options.arch })
  }
  await rm(stagingDir, { recursive: true, force: true })
  await mkdir(stagingDir, { recursive: true })
  const assetsDir = join(stagingDir, "assets")
  await bundleDesktopRenderer(assetsDir)
  try {
    await bundleDesktopMain({ includeAcceptance })
    await bundleDesktopPreload()
    await stageTerminalArtifact(join(stagingDir, "terminal"), terminalTarget)
    await writeFile(join(stagingDir, "package.json"), `${JSON.stringify({
      name: "wanex-desktop",
      assistantName: "Wanex",
      version: appVersion,
      private: true,
      author: "Wanex Project",
      main: "main.cjs"
    }, null, 2)}\n`, "utf8")
    return await auditDesktopStaging(stagingDir, { ...terminalTarget, includeAcceptance })
  } finally {
    await rm(rendererBuildDir, { recursive: true, force: true })
  }
}

export async function packageDesktop(options = {}) {
  const appVersion = normalizeDesktopReleaseVersion(options.appVersion ?? "0.0.0")
  const includeAcceptance = options.includeAcceptance === true
  const signing = resolveDesktopSigningConfig(options.env ?? process.env, {
    platform: process.platform
  })
  const staging = await buildDesktop({ appVersion, includeAcceptance })
  await prepareDesktopNativeArtifact()
  await assertNativeArtifactDirectory(nativeArtifactDir)
  const credential = await stageDesktopCredentialArtifact()
  await resolvePreparedElectronZipPath()
  await rm(packageOutputDir, { recursive: true, force: true })
  const outputPaths = await packager({
    dir: stagingDir,
    name: "Wanex",
    appVersion,
    buildVersion: appVersion,
    ...(signing.appBundleId === undefined ? {} : { appBundleId: signing.appBundleId }),
    platform: process.platform,
    arch: process.arch,
    asar: true,
    ignore: DESKTOP_ASAR_IGNORE,
    prune: true,
    overwrite: true,
    quiet: true,
    out: packageOutputDir,
    extraResource: [nativeArtifactDir, credentialArtifactDir, join(stagingDir, "terminal")],
    electronVersion,
    electronZipDir,
    ...signing.packagerOptions
  })
  if (outputPaths.length !== 1) {
    throw new Error(
      `expected one Desktop package, received ${outputPaths.length}`
    )
  }
  const packaged = await auditPackagedDesktop({
    packageDir: outputPaths[0],
    stagedNativeDir: nativeArtifactDir,
    stagedTerminalDir: join(stagingDir, "terminal"),
    stagedCredentialDir: credentialArtifactDir
  })
  return { staging, credential, packaged, signing: signing.summary }
}

export function createDesktopNativeArtifactStagePlan(options = {}) {
  const root = options.workspaceRoot ?? workspaceRoot
  const platform = options.platform ?? process.platform
  const arch = options.arch ?? process.arch
  const targetId = options.targetId ?? `${platform}-${arch}`
  return {
    command: options.nodeExecutable ?? process.execPath,
    args: [
      resolvePackageBinary("vite-plus", "vpx"),
      join(root, "scripts/stage-native-artifact.ts"),
      "--target",
      targetId
    ],
    cwd: root,
    targetId
  }
}

export async function prepareDesktopNativeArtifact(options = {}) {
  const plan = createDesktopNativeArtifactStagePlan(options)
  await execFileAsync(plan.command, plan.args, {
    cwd: plan.cwd,
    maxBuffer: 20 * 1024 * 1024
  })
  return {
    kind: "wanex.desktop.native-artifact-preparation-receipt",
    targetId: plan.targetId,
    outputDir: nativeArtifactDir
  }
}

export async function stageDesktopCredentialArtifact(options = {}) {
  const platform = options.platform ?? process.platform
  const arch = options.arch ?? process.arch
  const target = credentialTarget(platform, arch)
  if (`${process.platform}-${process.arch}` !== target.id && options.binaryPath === undefined) {
    throw new Error("Desktop credentials can only be staged on the host target")
  }
  const binaryPath = options.binaryPath ?? resolveInstalledKeyringBinary(target)
  const canonicalBinaryPath = await realpath(binaryPath)
  const binaryStatus = await stat(canonicalBinaryPath)
  if (!binaryStatus.isFile()) {
    throw new Error("Desktop keyring binding must be a regular file")
  }
  const binary = await readFile(canonicalBinaryPath)
  const manifest = {
    kind: "wanex.desktop-credential-artifact",
    version: 1,
    target: {
      id: target.id,
      platform,
      arch
    },
    keyring: {
      kind: "node-api-module",
      path: "keyring.node",
      bytes: binary.byteLength,
      sha256: createHash("sha256").update(binary).digest("hex")
    }
  }
  await rm(credentialArtifactDir, { recursive: true, force: true })
  await mkdir(credentialArtifactDir, { recursive: true })
  await Promise.all([
    writeFile(
      join(credentialArtifactDir, "desktop-credential-artifact.json"),
      `${JSON.stringify(manifest, null, 2)}\n`,
      "utf8"
    ),
    writeFile(join(credentialArtifactDir, "keyring.node"), binary)
  ])
  return {
    kind: "wanex.desktop.credential-staging-receipt",
    target: target.id,
    fileCount: 2,
    bytes: binary.byteLength,
    sha256: manifest.keyring.sha256
  }
}

export async function auditDesktopStaging(root = stagingDir, options = {}) {
  const manifest = JSON.parse(await readFile(join(root, "package.json"), "utf8"))
  if (
    manifest.main !== "main.cjs" ||
    manifest.author !== "Wanex Project" ||
    manifest.type !== undefined
  ) {
    throw new Error("Desktop staging manifest has an invalid entry")
  }
  if (manifest.dependencies !== undefined || manifest.devDependencies !== undefined) {
    throw new Error("Desktop staging manifest must not declare dependencies")
  }
  const files = await listFiles(root)
  await verifyTerminalArtifact(join(root, "terminal"), options)
  const nonTerminal = files.filter(item => !item.path.startsWith("terminal/")).map((item) => item.path)
  const requiredFiles = [
    "assets/app.css",
    "assets/app.js",
    "assets/diagram.js",
    "assets/terminal.css",
    "assets/terminal.js",
    "main.cjs",
    "package.json",
    "preload.cjs",
  ]
  const allowedStagingPath = (path) =>
    requiredFiles.includes(path) || /^assets\/chunks\/[A-Za-z0-9._-]+\.js$/.test(path)
  if (
    !requiredFiles.every((req) => nonTerminal.includes(req)) ||
    nonTerminal.some((path) => !allowedStagingPath(path))
  ) {
    throw new Error(
      `Desktop staging contains unexpected files: ${files.map((item) => item.path).join(",")}`
    )
  }
  const main = await readFile(join(root, "main.cjs"), "utf8")
  if (main.includes(workspaceRoot)) {
    throw new Error("workspace path leaked into Desktop staging")
  }
  if (!options.includeAcceptance && main.includes("WANEX_DESKTOP_PROOF_")) {
    throw new Error("acceptance proof hooks leaked into production Desktop main.cjs")
  }
  if (
    /sourceMappingURL/.test(main) ||
    /(?:\bfrom\s*|\bimport\s*\(|\brequire\s*\()\s*["']@wanex\//.test(main)
  ) {
    throw new Error("unbundled source reference in Desktop staging")
  }
  return {
    kind: "wanex.desktop.staging-receipt",
    fileCount: files.length,
    bytes: sumBytes(files),
    hasNodeModules: false
  }
}

export async function auditPackagedDesktop({
  packageDir,
  stagedNativeDir,
  stagedCredentialDir,
  stagedTerminalDir = join(stagingDir, "terminal"),
  platform,
  arch
}) {
  const resourcesDir = desktopResourcesDir(packageDir)
  const files = await listFiles(packageDir)
  const relativeResources = relative(packageDir, resourcesDir).replaceAll("\\", "/")
  const asarPath = `${relativeResources}/app.asar`
  const nativePrefix = `${relativeResources}/native/`
  const credentialPrefix = `${relativeResources}/credentials/`
  const nativeFiles = files.filter((item) => item.path.startsWith(nativePrefix))
  const credentialFiles = files.filter((item) =>
    item.path.startsWith(credentialPrefix)
  )
  if (!files.some((item) => item.path === asarPath)) {
    throw new Error("packaged Desktop application is missing app.asar")
  }
  const absoluteAsarPath = join(packageDir, asarPath)
  const asarEntries = listPackage(absoluteAsarPath, { isPack: false })
    .map(normalizeAsarEntry)
    .sort()
  const requiredAsarEntries = [
    "/assets",
    "/assets/app.css",
    "/assets/app.js",
    "/assets/diagram.js",
    "/assets/terminal.css",
    "/assets/terminal.js",
    "/main.cjs",
    "/package.json",
    "/preload.cjs",
  ]
  const allowedAsarEntry = (entry) =>
    requiredAsarEntries.includes(entry) ||
    entry === "/assets/chunks" ||
    /^\/assets\/chunks\/[A-Za-z0-9._-]+\.js$/.test(entry)
  if (
    !requiredAsarEntries.every((req) => asarEntries.includes(req)) ||
    asarEntries.some((entry) => !allowedAsarEntry(entry))
  ) {
    throw new Error(
      `packaged Desktop ASAR contains unexpected entries: ${asarEntries.join(",")}`
    )
  }
  const asarManifest = JSON.parse(
    extractFile(absoluteAsarPath, "package.json").toString("utf8")
  )
  if (
    asarManifest.main !== "main.cjs" ||
    asarManifest.dependencies !== undefined ||
    asarManifest.devDependencies !== undefined
  ) {
    throw new Error("packaged Desktop ASAR manifest violates policy")
  }
  if (files.some((item) => item.path.includes("app.asar.unpacked"))) {
    throw new Error("packaged Desktop must not contain app.asar.unpacked")
  }
  await assertExactResourceCopy({
    label: "native",
    packagedFiles: nativeFiles,
    packagedPrefix: nativePrefix,
    packagedDir: join(resourcesDir, "native"),
    stagedDir: stagedNativeDir,
    expectedFileCount: 2
  })
  await assertExactResourceCopy({
    label: "credential",
    packagedFiles: credentialFiles,
    packagedPrefix: credentialPrefix,
    packagedDir: join(resourcesDir, "credentials"),
    stagedDir: stagedCredentialDir,
    expectedFileCount: 2
  })
  const forbidden = files.filter((item) =>
    /(^|\/)(?:node_modules|src|test|tests|fixtures|stores|caches)(\/|$)/.test(item.path)
  )
  if (forbidden.length > 0) {
    throw new Error(
      `forbidden packaged Desktop paths: ${forbidden.map((item) => item.path).join(",")}`
    )
  }
  const terminalTarget = {
    ...(platform === undefined ? {} : { platform }),
    ...(arch === undefined ? {} : { arch })
  }
  const terminalPrefix = `${relativeResources}/terminal/`;
  const stagedTerminal = await verifyTerminalArtifact(stagedTerminalDir, terminalTarget);
  await verifyTerminalArtifact(join(resourcesDir, "terminal"), terminalTarget);
  await assertExactResourceCopy({ label: "terminal", packagedFiles: files.filter(item => item.path.startsWith(terminalPrefix)),
    packagedPrefix: terminalPrefix, packagedDir: join(resourcesDir, "terminal"), stagedDir: stagedTerminalDir,
    expectedFileCount: stagedTerminal.files.length + 1 });
  const asarBytes = files.find((item) => item.path === asarPath)?.bytes ?? 0
  return {
    kind: "wanex.desktop.package-receipt",
    packageDir,
    platform: process.platform,
    arch: process.arch,
    fileCount: files.length,
    unpackedBytes: sumBytes(files),
    asarBytes,
    asarEntryCount: asarEntries.length,
    nativeBytes: sumBytes(nativeFiles),
    nativeFileCount: nativeFiles.length,
    credentialBytes: sumBytes(credentialFiles),
    credentialFileCount: credentialFiles.length,
    hasApplicationNodeModules: false,
    hasAsarUnpacked: false
  }
}

export function normalizeAsarEntry(entry) {
  const normalized = entry.replaceAll("\\", "/")
  return normalized.startsWith("/") ? normalized : `/${normalized}`
}

export function packagedExecutable(packageDir) {
  if (process.platform === "darwin") {
    return join(packageDir, "Wanex.app/Contents/MacOS/Wanex")
  }
  return join(
    packageDir,
    process.platform === "win32" ? "Wanex.exe" : "Wanex"
  )
}

export function desktopResourcesDir(packageDir) {
  return process.platform === "darwin"
    ? join(packageDir, "Wanex.app/Contents/Resources")
    : join(packageDir, "resources")
}

async function bundleDesktopRenderer(assetsDir) {
  await rm(rendererBuildDir, { recursive: true, force: true })
  await mkdir(rendererBuildDir, { recursive: true })
  await mkdir(assetsDir, { recursive: true })
  const javascriptPath = join(assetsDir, "app.js")
  const stylesheetPath = join(assetsDir, "app.css")
  const providerMarkLicense = await readFile(join(workspaceRoot, "packages/assistant-ui/src/assets/provider-marks/LICENSE"), "utf8")
  const rendererBuild = await buildBrowser({
    root: workspaceRoot, entry: join(packageRoot, "src/renderer/entry.tsx"), outDir: assetsDir,
    fileName: "app.js", format: "es", codeSplitting: true, plugins: [await createWanexSourceResolver()],
    banner: `/*! Bundled provider marks: LobeHub lobe-icons v6.0.0\n${providerMarkLicense.trim()}\n*/`,
  })
  const [clientScript, stylesheet] = await Promise.all([
    readFile(javascriptPath, "utf8"),
    readFile(stylesheetPath, "utf8")
  ])
  if (clientScript.length === 0 || stylesheet.length === 0) {
    throw new Error("Desktop Renderer bundle is empty")
  }
  await writeFile(
    javascriptPath,
    `${clientScript}\n${await browserLicenseNotices(rendererBuild.modules, workspaceRoot)}`,
    "utf8",
  )
  const diagramPath = join(rendererBuildDir, "diagram.js")
  const diagramBuild = await buildBrowser({
    root: workspaceRoot, entry: join(workspaceRoot, "packages/assistant-ui/src/client/diagram-entry.ts"),
    outDir: rendererBuildDir, fileName: "diagram.js", format: "es",
  })
  const diagramScript = await browserLicenseNotices(diagramBuild.modules, workspaceRoot) + await readFile(diagramPath, "utf8")
  const { modules: _terminalModules, ...terminalFrame } = await buildTerminalFrame(workspaceRoot, join(rendererBuildDir, "terminal-frame"))
  await Promise.all([
    writeFile(join(assetsDir, "diagram.js"), diagramScript, "utf8"),
    writeFile(join(assetsDir, "terminal.js"), terminalFrame.script, "utf8"),
    writeFile(join(assetsDir, "terminal.css"), terminalFrame.stylesheet, "utf8"),
  ])
}

async function bundleDesktopMain({ includeAcceptance = false } = {}) {
  const plugins = [
    ...(includeAcceptance ? [] : [createDesktopProductionAcceptanceStubPlugin()]),
    await createWanexSourceResolver(),
  ]
  const result = await buildNode({
    cwd: workspaceRoot, entry: { main: join(packageRoot, "src/main.ts") }, outDir: stagingDir,
    format: "cjs", target: "es2022", minify: true, entryFileNames: "[name].cjs", external: ["electron"],
    plugins,
  })
  assertDesktopMainInputs(result.modules)
}

function createDesktopProductionAcceptanceStubPlugin() {
  const productionStub = join(packageRoot, "src/acceptance/main-bridge-production.ts")
  return {
    name: "wanex-desktop-production-acceptance-stub",
    resolveId(source, importer) {
      if (
        source === "./acceptance/main-bridge.js" &&
        importer?.replaceAll("\\", "/").endsWith("/apps/desktop/src/main.ts")
      ) {
        return productionStub
      }
    },
  }
}

export function assertDesktopMainInputs(moduleIds) {
  const forbidden = moduleIds.filter((path) =>
    /(?:^|\/)packages\/assistant-ui\/src\/generated\/(?:client-script|stylesheet)\.ts$/.test(
      path.replaceAll("\\", "/")
    )
  )
  if (forbidden.length > 0) {
    throw new Error(`Desktop must not bundle generic browser assets: ${forbidden.join(", ")}`)
  }
}

async function bundleDesktopPreload() {
  await buildNode({
    cwd: workspaceRoot, entry: { preload: join(packageRoot, "src/preload.ts") }, outDir: stagingDir,
    format: "cjs", target: "es2022", minify: true, entryFileNames: "[name].cjs", external: ["electron"],
  })
}

export async function createWanexSourceResolver() {
  const packageDirs = [
    "packages/protocol",
    "packages/storage",
    "packages/runtime",
    "packages/extension",
    "packages/plugin",
    "packages/mcp",
    "packages/team",
    "packages/local-credential-store",
    "packages/app",
    "apps/assistant",
    "apps/assistant-plugin-host",
    "packages/assistant-ui",
    "apps/assistant-host",
    "packages/workspace"
  ]
  const entries = new Map()
  for (const packageDir of packageDirs) {
    const absoluteDir = join(workspaceRoot, packageDir)
    const manifest = JSON.parse(await readFile(
      join(absoluteDir, "package.json"),
      "utf8"
    ))
    for (const [subpath, target] of Object.entries(manifest.exports)) {
      if (typeof target !== "string") {
        throw new Error(
          `unsupported workspace export for ${manifest.name}: ${subpath}`
        )
      }
      const specifier = subpath === "."
        ? manifest.name
        : `${manifest.name}/${subpath.slice(2)}`
      entries.set(specifier, resolve(absoluteDir, target))
    }
  }
  const credential = "\0wanex-desktop-injected-credential-store"
  return {
    name: "wanex-desktop-source-closure",
    resolveId(source) {
      if (!source.startsWith("@wanex/")) return
      if (source === "@wanex/local-credential-store/keychain") return credential
      const path = entries.get(source)
      if (path === undefined) throw new Error(`Desktop closure rejects workspace import: ${source}`)
      return path
    },
    load(id) {
      if (id === credential) return "export class WanexLocalKeychainSecretStore { constructor() { throw new Error('Desktop requires its verified injected credential binding') } }"
    },
  }
}

async function assertExactResourceCopy({
  label,
  packagedFiles,
  packagedPrefix,
  packagedDir,
  stagedDir,
  expectedFileCount
}) {
  if (packagedFiles.length !== expectedFileCount) {
    throw new Error(
      `packaged Desktop ${label} resource must contain ${expectedFileCount} files, received ${packagedFiles.length}`
    )
  }
  const stagedFiles = await listFiles(stagedDir)
  if (stagedFiles.length !== expectedFileCount) {
    throw new Error(
      `staged Desktop ${label} resource must contain ${expectedFileCount} files`
    )
  }
  for (const staged of stagedFiles) {
    const packaged = packagedFiles.find((item) =>
      item.path === `${packagedPrefix}${staged.path}`
    )
    if (packaged === undefined || packaged.bytes !== staged.bytes) {
      throw new Error(
        `packaged Desktop ${label} resource differs: ${staged.path}`
      )
    }
    const [stagedBytes, packagedBytes] = await Promise.all([
      readFile(join(stagedDir, staged.path)),
      readFile(join(packagedDir, staged.path))
    ])
    if (!stagedBytes.equals(packagedBytes)) {
      throw new Error(
        `packaged Desktop ${label} resource bytes differ: ${staged.path}`
      )
    }
  }
}

async function assertNativeArtifactDirectory(root) {
  const files = await listFiles(root)
  if (
    files.length !== 2 ||
    !files.some((item) => item.path === "runtime-artifacts.json")
  ) {
    throw new Error(
      "native artifact staging must contain one manifest and one executable"
    )
  }
}

function resolveInstalledKeyringBinary(target) {
  const credentialStoreRequire = createRequire(join(
    workspaceRoot,
    "packages/local-credential-store/package.json"
  ))
  const keyringManifest = credentialStoreRequire.resolve(
    "@napi-rs/keyring/package.json"
  )
  return createRequire(keyringManifest).resolve(target.packageName)
}

function credentialTarget(platform, arch) {
  const id = `${platform}-${arch}`
  const packageName = new Map([
    ["darwin-arm64", "@napi-rs/keyring-darwin-arm64"],
    ["darwin-x64", "@napi-rs/keyring-darwin-x64"],
    ["win32-x64", "@napi-rs/keyring-win32-x64-msvc"]
  ]).get(id)
  if (packageName === undefined) {
    throw new Error(`unsupported Desktop target: ${id}`)
  }
  return { id, packageName }
}

async function listFiles(root, current = root) {
  const entries = await readdir(current, { withFileTypes: true })
  const files = []
  for (const entry of entries) {
    const path = join(current, entry.name)
    if (entry.isDirectory()) {
      files.push(...await listFiles(root, path))
      continue
    }
    const status = await stat(path)
    files.push({
      path: relative(root, path).replaceAll("\\", "/"),
      bytes: status.size
    })
  }
  return files.sort((left, right) => left.path.localeCompare(right.path))
}

function sumBytes(files) {
  return files.reduce((sum, item) => sum + item.bytes, 0)
}

function parseArgs(args) {
  let packageApp = false
  for (const arg of args) {
    if (arg === "--package") packageApp = true
    else throw new Error(`unknown Desktop build argument: ${arg}`)
  }
  return { package: packageApp }
}
