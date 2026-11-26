export function browserAddress(input: string): string {
  if (!input || input.length > 4096 || /[\u0000-\u0020\u007f]/u.test(input)) throw new Error("Invalid web address");
  const url = new URL(/^[a-z][a-z\d+.-]*:/iu.test(input) ? input : `https://${input}`);
  if (!["http:", "https:"].includes(url.protocol) || url.username || url.password) throw new Error("Unsupported web address");
  return url.href;
}

const ALLOWED_POSIX_SHELLS = new Set([
  "/bin/zsh",
  "/bin/bash",
  "/bin/sh",
  "/usr/bin/zsh",
  "/usr/bin/bash",
  "/usr/bin/fish",
  "/opt/homebrew/bin/zsh",
  "/opt/homebrew/bin/bash",
  "/opt/homebrew/bin/fish",
  "/usr/local/bin/zsh",
  "/usr/local/bin/bash",
  "/usr/local/bin/fish",
]);

export function resolveTerminalShell(platform: NodeJS.Platform, source: NodeJS.ProcessEnv): string {
  if (platform === "win32") return source.COMSPEC ?? "C:\\Windows\\System32\\cmd.exe";
  const candidate = typeof source.SHELL === "string" ? source.SHELL.trim() : "";
  if (ALLOWED_POSIX_SHELLS.has(candidate)) return candidate;
  return platform === "darwin" ? "/bin/zsh" : "/bin/bash";
}

export function terminalEnvironment(source: NodeJS.ProcessEnv): Record<string, string> {
  const env: Record<string, string> = { TERM: "xterm-256color", COLORTERM: "truecolor", TERM_PROGRAM: "Wanex" };
  for (const key of [
    "PATH", "HOME", "USER", "LOGNAME", "SHELL", "LANG", "LC_ALL", "LC_CTYPE",
    "TMPDIR", "TEMP", "TMP", "SystemRoot", "WINDIR", "COMSPEC", "PATHEXT",
    "SSH_AUTH_SOCK", "NVM_DIR", "CARGO_HOME", "RUSTUP_HOME", "GOPATH",
    "VIRTUAL_ENV", "CONDA_PREFIX", "XDG_CONFIG_HOME", "XDG_DATA_HOME", "XDG_CACHE_HOME",
    "HTTP_PROXY", "HTTPS_PROXY", "NO_PROXY", "http_proxy", "https_proxy", "no_proxy",
  ]) {
    if (typeof source[key] === "string") env[key] = source[key]!;
  }
  return env;
}
export function validTabId(value: unknown): value is string {
  return typeof value === "string" && /^tool_[a-zA-Z0-9_-]{8,64}$/u.test(value);
}
export interface WorkbenchBounds { readonly x: number; readonly y: number; readonly width: number; readonly height: number }
export function validBounds(value: unknown): value is WorkbenchBounds {
  if (typeof value !== "object" || value === null) return false;
  const v = value as WorkbenchBounds;
  return [v.x, v.y, v.width, v.height].every(n => Number.isSafeInteger(n) && n >= 0 && n <= 16384) && v.width > 0 && v.height > 0;
}
