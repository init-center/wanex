export const DESKTOP_PACKAGING_TARGETS = new Map([
  ["darwin-arm64", { id: "darwin-arm64", platform: "darwin", arch: "arm64", keyringPackage: "@napi-rs/keyring-darwin-arm64" }],
  ["darwin-x64", { id: "darwin-x64", platform: "darwin", arch: "x64", keyringPackage: "@napi-rs/keyring-darwin-x64" }],
  ["win32-x64", { id: "win32-x64", platform: "win32", arch: "x64", keyringPackage: "@napi-rs/keyring-win32-x64-msvc" }],
  ["win32-arm64", { id: "win32-arm64", platform: "win32", arch: "arm64", keyringPackage: "@napi-rs/keyring-win32-arm64-msvc" }],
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
