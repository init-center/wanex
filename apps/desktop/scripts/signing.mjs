import { isAbsolute } from "node:path"

/**
 * Resolves env-gated code signing and notarization configuration for `@electron/packager`.
 *
 * Unsigned local/CI packaging is the default when no signing variables are set.
 * Partial, conflicting, or invalid signing/notarization variables fail closed.
 */
export function resolveDesktopSigningConfig(
  env = process.env,
  options = {}
) {
  const platform = options.platform ?? process.platform
  const requireSigned = parseBooleanFlag(env.WANEX_REQUIRE_SIGNED, "WANEX_REQUIRE_SIGNED")
  const appBundleId = optionalTrimmed(env.WANEX_MACOS_BUNDLE_ID)

  if (platform === "darwin") {
    return resolveDarwinSigningConfig(env, { requireSigned, appBundleId })
  }
  if (platform === "win32") {
    return resolveWindowsSigningConfig(env, { requireSigned })
  }
  if (requireSigned) {
    throw new Error(`WANEX_REQUIRE_SIGNED is not supported for platform: ${platform}`)
  }
  return unsignedResult(platform)
}

function resolveDarwinSigningConfig(env, { requireSigned, appBundleId }) {
  const identity = optionalTrimmed(env.WANEX_MACOS_SIGN_IDENTITY)
  const keychain = optionalTrimmed(env.WANEX_MACOS_KEYCHAIN)
  const entitlements = optionalTrimmed(env.WANEX_MACOS_ENTITLEMENTS)

  const keychainProfile = optionalTrimmed(env.WANEX_APPLE_KEYCHAIN_PROFILE)
  const appleKeychain = optionalTrimmed(env.WANEX_APPLE_KEYCHAIN)

  const appleId = optionalTrimmed(env.WANEX_APPLE_ID)
  const appleIdPassword = optionalTrimmed(env.WANEX_APPLE_ID_PASSWORD)
  const teamId = optionalTrimmed(env.WANEX_APPLE_TEAM_ID)

  const appleApiKey = optionalTrimmed(env.WANEX_APPLE_API_KEY)
  const appleApiKeyId = optionalTrimmed(env.WANEX_APPLE_API_KEY_ID)
  const appleApiIssuer = optionalTrimmed(env.WANEX_APPLE_API_ISSUER)

  const hasKeychainNotarize = keychainProfile !== undefined || appleKeychain !== undefined
  const hasPasswordNotarize =
    appleId !== undefined || appleIdPassword !== undefined || teamId !== undefined
  const hasApiKeyNotarize =
    appleApiKey !== undefined || appleApiKeyId !== undefined || appleApiIssuer !== undefined
  const notarizeStrategyCount =
    Number(hasKeychainNotarize) + Number(hasPasswordNotarize) + Number(hasApiKeyNotarize)

  if (notarizeStrategyCount > 1) {
    throw new Error(
      "conflicting macOS notarization credentials: choose only one of keychain profile, Apple ID password, or App Store Connect API key"
    )
  }

  if (identity === undefined) {
    if (keychain !== undefined || entitlements !== undefined) {
      throw new Error(
        "WANEX_MACOS_KEYCHAIN and WANEX_MACOS_ENTITLEMENTS require WANEX_MACOS_SIGN_IDENTITY"
      )
    }
    if (notarizeStrategyCount > 0) {
      throw new Error("macOS notarization requires WANEX_MACOS_SIGN_IDENTITY")
    }
    if (requireSigned) {
      throw new Error(
        "WANEX_REQUIRE_SIGNED requires WANEX_MACOS_SIGN_IDENTITY on darwin"
      )
    }
    return unsignedResult("darwin", appBundleId)
  }

  if (entitlements !== undefined && !isAbsolute(entitlements)) {
    throw new Error("WANEX_MACOS_ENTITLEMENTS must be an absolute file path")
  }

  let osxNotarize
  let notarizationStrategy = "none"

  if (hasKeychainNotarize) {
    if (keychainProfile === undefined) {
      throw new Error("WANEX_APPLE_KEYCHAIN requires WANEX_APPLE_KEYCHAIN_PROFILE")
    }
    osxNotarize = {
      keychainProfile,
      ...(appleKeychain === undefined ? {} : { keychain: appleKeychain })
    }
    notarizationStrategy = "keychain-profile"
  } else if (hasPasswordNotarize) {
    const missing = []
    if (appleId === undefined) missing.push("WANEX_APPLE_ID")
    if (appleIdPassword === undefined) missing.push("WANEX_APPLE_ID_PASSWORD")
    if (teamId === undefined) missing.push("WANEX_APPLE_TEAM_ID")
    if (missing.length > 0) {
      throw new Error(
        `incomplete macOS Apple ID notarization credentials: missing ${missing.join(", ")}`
      )
    }
    osxNotarize = {
      appleId,
      appleIdPassword,
      teamId
    }
    notarizationStrategy = "apple-id"
  } else if (hasApiKeyNotarize) {
    const missing = []
    if (appleApiKey === undefined) missing.push("WANEX_APPLE_API_KEY")
    if (appleApiKeyId === undefined) missing.push("WANEX_APPLE_API_KEY_ID")
    if (missing.length > 0) {
      throw new Error(
        `incomplete macOS API key notarization credentials: missing ${missing.join(", ")}`
      )
    }
    if (!isAbsolute(appleApiKey)) {
      throw new Error("WANEX_APPLE_API_KEY must be an absolute path to the .p8 key file")
    }
    osxNotarize = {
      appleApiKey,
      appleApiKeyId,
      ...(appleApiIssuer === undefined ? {} : { appleApiIssuer })
    }
    notarizationStrategy = "api-key"
  }

  const osxSign = {
    identity,
    continueOnError: false,
    ...(keychain === undefined ? {} : { keychain }),
    optionsForFile: () => ({
      hardenedRuntime: true,
      ...(entitlements === undefined ? {} : { entitlements })
    })
  }

  const notarized = osxNotarize !== undefined
  return {
    summary: {
      platform: "darwin",
      mode: notarized ? "signed-and-notarized" : "signed",
      signed: true,
      notarized,
      notarizationStrategy
    },
    ...(appBundleId === undefined ? {} : { appBundleId }),
    darwinIdentity: identity,
    darwinKeychain: keychain,
    packagerOptions: {
      osxSign,
      ...(osxNotarize === undefined ? {} : { osxNotarize })
    }
  }
}

function resolveWindowsSigningConfig(env, { requireSigned }) {
  const certificateFile = optionalTrimmed(env.WANEX_WINDOWS_CERT_FILE)
  const certificatePassword = optionalTrimmed(env.WANEX_WINDOWS_CERT_PASSWORD)
  const timestampServer = optionalTrimmed(env.WANEX_WINDOWS_TIMESTAMP_URL)

  if (certificateFile === undefined && certificatePassword === undefined && timestampServer === undefined) {
    if (requireSigned) {
      throw new Error(
        "WANEX_REQUIRE_SIGNED requires WANEX_WINDOWS_CERT_FILE and WANEX_WINDOWS_CERT_PASSWORD on win32"
      )
    }
    return unsignedResult("win32")
  }

  const missing = []
  if (certificateFile === undefined) missing.push("WANEX_WINDOWS_CERT_FILE")
  if (certificatePassword === undefined) missing.push("WANEX_WINDOWS_CERT_PASSWORD")
  if (missing.length > 0) {
    throw new Error(
      `incomplete Windows Authenticode credentials: missing ${missing.join(", ")}`
    )
  }

  const resolvedTimestamp = timestampServer ?? "http://timestamp.digicert.com"
  assertHttpTimestampUrl(resolvedTimestamp)

  return {
    summary: {
      platform: "win32",
      mode: "signed",
      signed: true,
      notarized: false,
      notarizationStrategy: "none"
    },
    packagerOptions: {
      osxSign: false,
      windowsSign: {
        certificateFile,
        certificatePassword,
        timestampServer: resolvedTimestamp,
        hashes: ["sha256"],
        continueOnError: false
      }
    }
  }
}

function unsignedResult(platform, appBundleId) {
  return {
    summary: {
      platform,
      mode: "unsigned",
      signed: false,
      notarized: false,
      notarizationStrategy: "none"
    },
    ...(appBundleId === undefined ? {} : { appBundleId }),
    packagerOptions: {
      osxSign: false
    }
  }
}

function optionalTrimmed(value) {
  if (typeof value !== "string") return undefined
  const trimmed = value.trim()
  return trimmed.length === 0 ? undefined : trimmed
}

function parseBooleanFlag(value, name) {
  const trimmed = optionalTrimmed(value)
  if (trimmed === undefined || trimmed === "0" || trimmed === "false") {
    return false
  }
  if (trimmed === "1" || trimmed === "true") {
    return true
  }
  throw new Error(`${name} must be 1, 0, true, or false`)
}

function assertHttpTimestampUrl(value) {
  let parsed
  try {
    parsed = new URL(value)
  } catch {
    throw new Error("WANEX_WINDOWS_TIMESTAMP_URL must be a valid http or https URL")
  }
  if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
    throw new Error("WANEX_WINDOWS_TIMESTAMP_URL must use http or https")
  }
}
