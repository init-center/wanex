import { mkdtemp, rm, writeFile } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { afterEach, describe, expect, it } from "vite-plus/test"
import { normalizeDesktopReleaseVersion } from "../scripts/build.mjs"
import {
  assertDesktopReleaseManifest,
  createDesktopReleaseManifest,
  formatSha256Sums,
  parseDistributeArgs,
  sha256FileStream
} from "../scripts/distribute.mjs"
import { resolveDesktopSigningConfig } from "../scripts/signing.mjs"

const tempDirs = []

afterEach(async () => {
  await Promise.all(
    tempDirs.splice(0).map((dir) => rm(dir, { recursive: true, force: true }))
  )
})

describe("Desktop signing configuration", () => {
  it("defaults to unsigned packaging when no signing variables are present", () => {
    const darwin = resolveDesktopSigningConfig({}, { platform: "darwin" })
    expect(darwin.summary).toEqual({
      platform: "darwin",
      mode: "unsigned",
      signed: false,
      notarized: false,
      notarizationStrategy: "none"
    })
    expect(darwin.packagerOptions).toEqual({ osxSign: false })

    const win32 = resolveDesktopSigningConfig({}, { platform: "win32" })
    expect(win32.summary.signed).toBe(false)
    expect(win32.packagerOptions).toEqual({ osxSign: false })
  })

  it("configures hardened macOS signing and all three notarytool strategies", () => {
    const signedOnly = resolveDesktopSigningConfig(
      {
        WANEX_MACOS_SIGN_IDENTITY: "Developer ID Application: Example Corp (TEAM123456)",
        WANEX_MACOS_ENTITLEMENTS: "/tmp/entitlements.plist",
        WANEX_MACOS_BUNDLE_ID: "dev.wanex.desktop"
      },
      { platform: "darwin" }
    )
    expect(signedOnly.summary).toEqual({
      platform: "darwin",
      mode: "signed",
      signed: true,
      notarized: false,
      notarizationStrategy: "none"
    })
    expect(signedOnly.appBundleId).toBe("dev.wanex.desktop")
    expect(signedOnly.packagerOptions.osxSign.continueOnError).toBe(false)
    expect(signedOnly.packagerOptions.osxSign.optionsForFile()).toEqual({
      hardenedRuntime: true,
      entitlements: "/tmp/entitlements.plist"
    })
    expect(signedOnly.packagerOptions.osxNotarize).toBeUndefined()

    const appleIdNotarize = resolveDesktopSigningConfig(
      {
        WANEX_MACOS_SIGN_IDENTITY: "Developer ID Application: Example Corp (TEAM123456)",
        WANEX_APPLE_ID: "release@example.com",
        WANEX_APPLE_ID_PASSWORD: "app-specific-password",
        WANEX_APPLE_TEAM_ID: "TEAM123456"
      },
      { platform: "darwin" }
    )
    expect(appleIdNotarize.summary).toEqual({
      platform: "darwin",
      mode: "signed-and-notarized",
      signed: true,
      notarized: true,
      notarizationStrategy: "apple-id"
    })
    expect(appleIdNotarize.packagerOptions.osxNotarize).toEqual({
      appleId: "release@example.com",
      appleIdPassword: "app-specific-password",
      teamId: "TEAM123456"
    })

    const apiKeyNotarize = resolveDesktopSigningConfig(
      {
        WANEX_MACOS_SIGN_IDENTITY: "Developer ID Application: Example Corp (TEAM123456)",
        WANEX_APPLE_API_KEY: "/tmp/AuthKey_ABC123.p8",
        WANEX_APPLE_API_KEY_ID: "ABC123",
        WANEX_APPLE_API_ISSUER: "00000000-0000-0000-0000-000000000000"
      },
      { platform: "darwin" }
    )
    expect(apiKeyNotarize.summary.notarizationStrategy).toBe("api-key")
    expect(apiKeyNotarize.packagerOptions.osxNotarize).toEqual({
      appleApiKey: "/tmp/AuthKey_ABC123.p8",
      appleApiKeyId: "ABC123",
      appleApiIssuer: "00000000-0000-0000-0000-000000000000"
    })

    const keychainNotarize = resolveDesktopSigningConfig(
      {
        WANEX_MACOS_SIGN_IDENTITY: "Developer ID Application: Example Corp (TEAM123456)",
        WANEX_APPLE_KEYCHAIN_PROFILE: "wanex-notary"
      },
      { platform: "darwin" }
    )
    expect(keychainNotarize.summary.notarizationStrategy).toBe("keychain-profile")
    expect(keychainNotarize.packagerOptions.osxNotarize).toEqual({
      keychainProfile: "wanex-notary"
    })
  })

  it("configures Windows Authenticode signing and fails closed on partial or required-signed misconfiguration", () => {
    const winSigned = resolveDesktopSigningConfig(
      {
        WANEX_WINDOWS_CERT_FILE: "C:\\certs\\wanex.pfx",
        WANEX_WINDOWS_CERT_PASSWORD: "secret",
        WANEX_WINDOWS_TIMESTAMP_URL: "https://timestamp.digicert.com"
      },
      { platform: "win32" }
    )
    expect(winSigned.summary).toEqual({
      platform: "win32",
      mode: "signed",
      signed: true,
      notarized: false,
      notarizationStrategy: "none"
    })
    expect(winSigned.packagerOptions.windowsSign).toEqual({
      certificateFile: "C:\\certs\\wanex.pfx",
      certificatePassword: "secret",
      timestampServer: "https://timestamp.digicert.com",
      hashes: ["sha256"],
      continueOnError: false
    })

    expect(() =>
      resolveDesktopSigningConfig({ WANEX_REQUIRE_SIGNED: "1" }, { platform: "darwin" })
    ).toThrow("WANEX_REQUIRE_SIGNED requires WANEX_MACOS_SIGN_IDENTITY")

    expect(() =>
      resolveDesktopSigningConfig({ WANEX_REQUIRE_SIGNED: "1" }, { platform: "win32" })
    ).toThrow("WANEX_REQUIRE_SIGNED requires WANEX_WINDOWS_CERT_FILE")

    expect(() =>
      resolveDesktopSigningConfig(
        { WANEX_APPLE_KEYCHAIN_PROFILE: "profile-without-sign" },
        { platform: "darwin" }
      )
    ).toThrow("macOS notarization requires WANEX_MACOS_SIGN_IDENTITY")

    expect(() =>
      resolveDesktopSigningConfig(
        {
          WANEX_MACOS_SIGN_IDENTITY: "Dev ID",
          WANEX_APPLE_ID: "a@b.com"
        },
        { platform: "darwin" }
      )
    ).toThrow("missing WANEX_APPLE_ID_PASSWORD, WANEX_APPLE_TEAM_ID")

    expect(() =>
      resolveDesktopSigningConfig(
        {
          WANEX_MACOS_SIGN_IDENTITY: "Dev ID",
          WANEX_APPLE_KEYCHAIN_PROFILE: "prof",
          WANEX_APPLE_API_KEY: "/tmp/key.p8",
          WANEX_APPLE_API_KEY_ID: "KEY1"
        },
        { platform: "darwin" }
      )
    ).toThrow("conflicting macOS notarization credentials")

    expect(() =>
      resolveDesktopSigningConfig(
        { WANEX_WINDOWS_CERT_FILE: "C:\\certs\\wanex.pfx" },
        { platform: "win32" }
      )
    ).toThrow("missing WANEX_WINDOWS_CERT_PASSWORD")
  })
})

describe("Desktop release distribution contracts", () => {
  it("parses distribute arguments and validates semver release versions", () => {
    expect(parseDistributeArgs(["--", "--skip-package", "--version", "1.2.3-rc.1"])).toMatchObject({
      skipPackage: true,
      appVersion: "1.2.3-rc.1"
    })
    expect(() => parseDistributeArgs(["--unknown"])).toThrow("unknown Desktop distribute argument")
    expect(() => normalizeDesktopReleaseVersion("not-a-version")).toThrow(
      "invalid Desktop release version"
    )
  })

  it("produces deterministic SHA256SUMS and validates release manifests", async () => {
    const dir = await mkdtemp(join(tmpdir(), "wanex-dist-hash-"))
    tempDirs.push(dir)
    const samplePath = join(dir, "sample.bin")
    await writeFile(samplePath, "wanex-release-artifact", "utf8")
    const digest = await sha256FileStream(samplePath)
    expect(digest).toMatch(/^[a-f0-9]{64}$/)

    const manifest = createDesktopReleaseManifest({
      appVersion: "0.1.0",
      target: { id: "darwin-arm64", platform: "darwin", arch: "arm64" },
      signing: {
        mode: "unsigned",
        signed: false,
        notarized: false,
        notarizationStrategy: "none"
      },
      appAsarSha256: "a".repeat(64),
      artifacts: [
        { kind: "zip", fileName: "Wanex-0.1.0-darwin-arm64.zip", bytes: 2048, sha256: "b".repeat(64) },
        { kind: "dmg", fileName: "Wanex-0.1.0-darwin-arm64.dmg", bytes: 1024, sha256: digest }
      ]
    })

    expect(() => assertDesktopReleaseManifest(manifest)).not.toThrow()
    expect(manifest.artifacts.map((item) => item.fileName)).toEqual([
      "Wanex-0.1.0-darwin-arm64.dmg",
      "Wanex-0.1.0-darwin-arm64.zip"
    ])
    expect(formatSha256Sums(manifest.artifacts)).toBe(
      `${digest}  Wanex-0.1.0-darwin-arm64.dmg\n${"b".repeat(64)}  Wanex-0.1.0-darwin-arm64.zip\n`
    )

    expect(() =>
      assertDesktopReleaseManifest({
        ...manifest,
        artifacts: [manifest.artifacts[0]]
      })
    ).toThrow("must contain dmg,zip")

    expect(() =>
      assertDesktopReleaseManifest({
        ...manifest,
        signing: { ...manifest.signing, signed: false, notarized: true }
      })
    ).toThrow("cannot be notarized without signing")

    const linuxManifest = createDesktopReleaseManifest({
      appVersion: "0.1.0",
      target: { id: "linux-x64", platform: "linux", arch: "x64" },
      signing: {
        mode: "unsigned",
        signed: false,
        notarized: false,
        notarizationStrategy: "none"
      },
      appAsarSha256: "a".repeat(64),
      artifacts: [
        { kind: "tar.gz", fileName: "Wanex-0.1.0-linux-x64.tar.gz", bytes: 4096, sha256: digest }
      ]
    })
    expect(() => assertDesktopReleaseManifest(linuxManifest)).not.toThrow()
    expect(() =>
      assertDesktopReleaseManifest({
        ...linuxManifest,
        target: { id: "win32-arm64", platform: "win32", arch: "arm64" },
        artifacts: [
          { kind: "zip", fileName: "Wanex-0.1.0-win32-arm64.zip", bytes: 4096, sha256: digest }
        ]
      })
    ).not.toThrow()
  })
})
