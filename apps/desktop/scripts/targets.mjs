export const DESKTOP_PACKAGING_TARGETS = new Map([
  [
    "darwin-arm64",
    {
      id: "darwin-arm64",
      platform: "darwin",
      arch: "arm64",
      rustTarget: "aarch64-apple-darwin",
      keyringPackage: "@napi-rs/keyring-darwin-arm64",
      archiveKinds: ["dmg", "zip"],
    },
  ],
  [
    "darwin-x64",
    {
      id: "darwin-x64",
      platform: "darwin",
      arch: "x64",
      rustTarget: "x86_64-apple-darwin",
      keyringPackage: "@napi-rs/keyring-darwin-x64",
      archiveKinds: ["dmg", "zip"],
    },
  ],
  [
    "win32-x64",
    {
      id: "win32-x64",
      platform: "win32",
      arch: "x64",
      rustTarget: "x86_64-pc-windows-msvc",
      keyringPackage: "@napi-rs/keyring-win32-x64-msvc",
      archiveKinds: ["zip"],
    },
  ],
  [
    "win32-arm64",
    {
      id: "win32-arm64",
      platform: "win32",
      arch: "arm64",
      rustTarget: "aarch64-pc-windows-msvc",
      keyringPackage: "@napi-rs/keyring-win32-arm64-msvc",
      archiveKinds: ["zip"],
    },
  ],
  [
    "linux-x64",
    {
      id: "linux-x64",
      platform: "linux",
      arch: "x64",
      rustTarget: "x86_64-unknown-linux-gnu",
      keyringPackage: "@napi-rs/keyring-linux-x64-gnu",
      archiveKinds: ["tar.gz"],
    },
  ],
  [
    "linux-arm64",
    {
      id: "linux-arm64",
      platform: "linux",
      arch: "arm64",
      rustTarget: "aarch64-unknown-linux-gnu",
      keyringPackage: "@napi-rs/keyring-linux-arm64-gnu",
      archiveKinds: ["tar.gz"],
    },
  ],
]);

export function resolveDesktopPackagingTarget(options = {}, label = "Desktop target") {
  const platform = options.platform ?? process.platform;
  const arch = options.arch ?? process.arch;
  const id = `${platform}-${arch}`;
  const target = DESKTOP_PACKAGING_TARGETS.get(id);
  if (target === undefined) {
    throw new Error(`unsupported ${label}: ${id}`);
  }
  return target;
}
