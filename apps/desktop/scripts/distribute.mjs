#!/usr/bin/env node
import { createHash } from "node:crypto"
import { execFile } from "node:child_process"
import { createReadStream } from "node:fs"
import {
  mkdir,
  mkdtemp,
  readFile,
  rm,
  stat,
  symlink,
  writeFile
} from "node:fs/promises"
import { basename, dirname, join, resolve } from "node:path"
import { promisify } from "node:util"
import {
  desktopResourcesDir,
  distributionRoot,
  normalizeDesktopReleaseVersion,
  packageDesktop,
  packageOutputDir,
  packageRoot,
  packagedExecutable
} from "./build.mjs"
import { resolveDesktopSigningConfig } from "./signing.mjs"
import { DESKTOP_PACKAGING_TARGETS } from "./targets.mjs"

const execFileAsync = promisify(execFile)
export const defaultReleaseOutputDir = join(distributionRoot, "release")

if (import.meta.main) {
  const options = parseDistributeArgs(process.argv.slice(2))
  const manifest = await distributeDesktop(options)
  process.stdout.write(`${JSON.stringify(manifest, null, 2)}\n`)
}

export function parseDistributeArgs(args) {
  const parsed = {
    skipPackage: false,
    outputDir: defaultReleaseOutputDir,
    appVersion: undefined
  }
  for (let index = 0; index < args.length; index += 1) {
    const arg = args[index]
    if (arg === "--") continue
    if (arg === "--skip-package") {
      parsed.skipPackage = true
      continue
    }
    if (arg === "--output-dir") {
      const value = args[index + 1]
      if (!value) throw new Error("--output-dir requires a value")
      parsed.outputDir = resolve(value)
      index += 1
      continue
    }
    if (arg === "--version") {
      const value = args[index + 1]
      if (!value) throw new Error("--version requires a value")
      parsed.appVersion = normalizeDesktopReleaseVersion(value)
      index += 1
      continue
    }
    throw new Error(`unknown Desktop distribute argument: ${String(arg)}`)
  }
  return parsed
}

export async function distributeDesktop(options = {}) {
  const platform = options.platform ?? process.platform
  const arch = options.arch ?? process.arch
  const targetId = `${platform}-${arch}`
  assertSupportedDistributeTarget(targetId)

  const env = options.env ?? process.env
  const signing = resolveDesktopSigningConfig(env, { platform })
  const desktopManifest = JSON.parse(
    await readFile(join(packageRoot, "package.json"), "utf8")
  )
  const appVersion = normalizeDesktopReleaseVersion(
    options.appVersion ?? desktopManifest.version ?? "0.0.0"
  )
  const outputDir = resolve(options.outputDir ?? defaultReleaseOutputDir)

  let packageDir
  if (options.skipPackage === true) {
    packageDir = options.packageDir ?? join(packageOutputDir, `Wanex-${targetId}`)
    await assertRegularFile(packagedExecutable(packageDir), "packaged Desktop executable")
  } else {
    const receipt = await packageDesktop({ env, appVersion })
    packageDir = receipt.packaged.packageDir
  }

  const asarPath = join(desktopResourcesDir(packageDir), "app.asar")
  await assertRegularFile(asarPath, "packaged Desktop app.asar")
  const appAsarSha256 = await sha256FileStream(asarPath)

  await mkdir(outputDir, { recursive: true })
  const artifacts =
    platform === "darwin"
      ? await buildDarwinReleaseArtifacts({
          packageDir,
          outputDir,
          appVersion,
          targetId,
          signing
        })
      : platform === "win32"
        ? await buildWindowsReleaseArtifacts({
            packageDir,
            outputDir,
            appVersion,
            targetId,
            env
          })
        : await buildLinuxReleaseArtifacts({
            packageDir,
            outputDir,
            appVersion,
            targetId
          })

  const manifest = createDesktopReleaseManifest({
    appVersion,
    target: { id: targetId, platform, arch },
    signing: signing.summary,
    appAsarSha256,
    artifacts
  })
  assertDesktopReleaseManifest(manifest)

  const checksumText = formatSha256Sums(manifest.artifacts)
  await Promise.all([
    writeFile(join(outputDir, "SHA256SUMS.txt"), checksumText, "utf8"),
    writeFile(
      join(outputDir, "release-manifest.json"),
      `${JSON.stringify(manifest, null, 2)}\n`,
      "utf8"
    )
  ])
  return manifest
}

async function buildDarwinReleaseArtifacts({
  packageDir,
  outputDir,
  appVersion,
  targetId,
  signing
}) {
  const appPath = join(packageDir, "Wanex.app")
  const appStat = await stat(appPath)
  if (!appStat.isDirectory()) {
    throw new Error(`packaged macOS bundle is missing: ${appPath}`)
  }

  const zipFileName = `Wanex-${appVersion}-${targetId}.zip`
  const dmgFileName = `Wanex-${appVersion}-${targetId}.dmg`
  const zipPath = join(outputDir, zipFileName)
  const dmgPath = join(outputDir, dmgFileName)

  await Promise.all([
    rm(zipPath, { force: true }),
    rm(dmgPath, { force: true })
  ])

  await execFileAsync("ditto", [
    "-c",
    "-k",
    "--sequesterRsrc",
    "--keepParent",
    appPath,
    zipPath
  ], { maxBuffer: 20 * 1024 * 1024 })

  const dmgStage = await mkdtemp(join(outputDir, ".dmg-staging-"))
  try {
    await execFileAsync("ditto", [appPath, join(dmgStage, "Wanex.app")], {
      maxBuffer: 20 * 1024 * 1024
    })
    await symlink("/Applications", join(dmgStage, "Applications"))
    await execFileAsync("hdiutil", [
      "create",
      "-volname",
      "Wanex",
      "-srcfolder",
      dmgStage,
      "-ov",
      "-format",
      "UDZO",
      dmgPath
    ], { maxBuffer: 20 * 1024 * 1024 })

    if (signing.summary.signed && signing.darwinIdentity) {
      await execFileAsync("codesign", [
        "--force",
        "--sign",
        signing.darwinIdentity,
        "--timestamp",
        ...(signing.darwinKeychain ? ["--keychain", signing.darwinKeychain] : []),
        dmgPath
      ], { maxBuffer: 20 * 1024 * 1024 })
    }

    await execFileAsync("hdiutil", ["imageinfo", dmgPath], {
      maxBuffer: 20 * 1024 * 1024
    })
  } finally {
    await rm(dmgStage, { recursive: true, force: true })
  }

  return await Promise.all([
    describeArtifact("dmg", dmgPath),
    describeArtifact("zip", zipPath)
  ])
}

async function buildWindowsReleaseArtifacts({
  packageDir,
  outputDir,
  appVersion,
  targetId,
  env
}) {
  const zipFileName = `Wanex-${appVersion}-${targetId}.zip`
  const zipPath = join(outputDir, zipFileName)
  await rm(zipPath, { force: true })
  await execFileAsync(
    "powershell.exe",
    [
      "-NoProfile",
      "-NonInteractive",
      "-Command",
      "Compress-Archive -LiteralPath $env:WANEX_ARCHIVE_SRC -DestinationPath $env:WANEX_ARCHIVE_DST -Force"
    ],
    {
      env: {
        ...env,
        WANEX_ARCHIVE_SRC: packageDir,
        WANEX_ARCHIVE_DST: zipPath
      },
      maxBuffer: 20 * 1024 * 1024
    }
  )
  return [await describeArtifact("zip", zipPath)]
}

async function buildLinuxReleaseArtifacts({
  packageDir,
  outputDir,
  appVersion,
  targetId
}) {
  const tarFileName = `Wanex-${appVersion}-${targetId}.tar.gz`
  const tarPath = join(outputDir, tarFileName)
  await rm(tarPath, { force: true })
  await execFileAsync(
    "tar",
    ["-czf", tarPath, "-C", dirname(packageDir), basename(packageDir)],
    { maxBuffer: 20 * 1024 * 1024 }
  )
  return [await describeArtifact("tar.gz", tarPath)]
}

async function describeArtifact(kind, filePath) {
  const fileStat = await assertRegularFile(filePath, `${kind} release artifact`)
  const sha256 = await sha256FileStream(filePath)
  return {
    kind,
    fileName: basename(filePath),
    bytes: fileStat.size,
    sha256
  }
}

export function createDesktopReleaseManifest({
  appVersion,
  target,
  signing,
  appAsarSha256,
  artifacts
}) {
  const sortedArtifacts = [...artifacts]
    .map((item) => ({
      kind: item.kind,
      fileName: item.fileName,
      bytes: item.bytes,
      sha256: item.sha256
    }))
    .sort((left, right) => left.fileName.localeCompare(right.fileName))

  return {
    kind: "wanex.desktop.release-manifest",
    version: 1,
    appVersion: normalizeDesktopReleaseVersion(appVersion),
    target: {
      id: target.id,
      platform: target.platform,
      arch: target.arch
    },
    signing: {
      mode: signing.mode,
      signed: signing.signed === true,
      notarized: signing.notarized === true,
      notarizationStrategy: signing.notarizationStrategy
    },
    appAsarSha256,
    artifacts: sortedArtifacts
  }
}

export function assertDesktopReleaseManifest(manifest) {
  if (manifest === null || typeof manifest !== "object" || Array.isArray(manifest)) {
    throw new Error("Desktop release manifest must be an object")
  }
  assertExactKeys(
    manifest,
    ["appAsarSha256", "appVersion", "artifacts", "kind", "signing", "target", "version"],
    "Desktop release manifest"
  )
  if (manifest.kind !== "wanex.desktop.release-manifest") {
    throw new Error("Desktop release manifest kind is invalid")
  }
  if (manifest.version !== 1) {
    throw new Error("Desktop release manifest version is invalid")
  }
  normalizeDesktopReleaseVersion(manifest.appVersion)
  assertSha256(manifest.appAsarSha256, "Desktop release appAsarSha256")

  const target = manifest.target
  if (target === null || typeof target !== "object" || Array.isArray(target)) {
    throw new Error("Desktop release manifest target must be an object")
  }
  assertExactKeys(target, ["arch", "id", "platform"], "Desktop release target")
  assertSupportedDistributeTarget(target.id)
  if (`${target.platform}-${target.arch}` !== target.id) {
    throw new Error("Desktop release target platform/arch does not match id")
  }

  const signing = manifest.signing
  if (signing === null || typeof signing !== "object" || Array.isArray(signing)) {
    throw new Error("Desktop release manifest signing must be an object")
  }
  assertExactKeys(
    signing,
    ["mode", "notarizationStrategy", "notarized", "signed"],
    "Desktop release signing"
  )
  if (!["unsigned", "signed", "signed-and-notarized"].includes(signing.mode)) {
    throw new Error(`invalid Desktop release signing mode: ${String(signing.mode)}`)
  }
  if (
    !["none", "keychain-profile", "apple-id", "api-key"].includes(
      signing.notarizationStrategy
    )
  ) {
    throw new Error(
      `invalid Desktop release notarizationStrategy: ${String(signing.notarizationStrategy)}`
    )
  }
  if (signing.notarized && !signing.signed) {
    throw new Error("Desktop release cannot be notarized without signing")
  }

  if (!Array.isArray(manifest.artifacts) || manifest.artifacts.length === 0) {
    throw new Error("Desktop release manifest must include artifacts")
  }
  const targetSpec = assertSupportedDistributeTarget(target.id)
  const expectedKinds = [...targetSpec.archiveKinds].sort()
  const actualKinds = manifest.artifacts.map((item) => item.kind).sort()
  if (JSON.stringify(actualKinds) !== JSON.stringify(expectedKinds)) {
    throw new Error(
      `Desktop release artifacts must contain ${expectedKinds.join(",")}, received ${actualKinds.join(",")}`
    )
  }
  for (const artifact of manifest.artifacts) {
    if (artifact === null || typeof artifact !== "object" || Array.isArray(artifact)) {
      throw new Error("Desktop release artifact entry must be an object")
    }
    assertExactKeys(artifact, ["bytes", "fileName", "kind", "sha256"], "Desktop release artifact")
    if (
      typeof artifact.fileName !== "string" ||
      artifact.fileName.length === 0 ||
      artifact.fileName.includes("/") ||
      artifact.fileName.includes("\\")
    ) {
      throw new Error("Desktop release artifact fileName must be a basename")
    }
    if (!Number.isSafeInteger(artifact.bytes) || artifact.bytes <= 0) {
      throw new Error(`Desktop release artifact bytes must be positive: ${artifact.fileName}`)
    }
    assertSha256(artifact.sha256, `Desktop release artifact sha256 (${artifact.fileName})`)
  }
  return manifest
}

export function formatSha256Sums(artifacts) {
  return `${[...artifacts]
    .sort((left, right) => left.fileName.localeCompare(right.fileName))
    .map((item) => `${item.sha256}  ${item.fileName}`)
    .join("\n")}\n`
}

export async function sha256FileStream(filePath) {
  const hash = createHash("sha256")
  await new Promise((resolvePromise, rejectPromise) => {
    const stream = createReadStream(filePath)
    stream.on("data", (chunk) => hash.update(chunk))
    stream.on("error", rejectPromise)
    stream.on("end", resolvePromise)
  })
  return hash.digest("hex")
}

function assertSupportedDistributeTarget(targetId) {
  const target = DESKTOP_PACKAGING_TARGETS.get(targetId)
  if (target === undefined) {
    throw new Error(`unsupported Desktop distribution target: ${targetId}`)
  }
  return target
}

async function assertRegularFile(filePath, label) {
  const status = await stat(filePath)
  if (!status.isFile()) {
    throw new Error(`${label} must be a regular file: ${filePath}`)
  }
  return status
}

function assertSha256(value, label) {
  if (typeof value !== "string" || !/^[a-f0-9]{64}$/.test(value)) {
    throw new Error(`${label} must be a 64-character lowercase SHA-256 hex digest`)
  }
}

function assertExactKeys(value, expected, label) {
  const actual = Object.keys(value).sort()
  const sortedExpected = [...expected].sort()
  if (JSON.stringify(actual) !== JSON.stringify(sortedExpected)) {
    throw new Error(`${label} contains unexpected fields: ${actual.join(",")}`)
  }
}
