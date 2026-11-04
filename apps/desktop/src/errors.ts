export function formatWanexDesktopError(error: unknown): string {
  const value = boundedDesktopError(error);
  const diagnostic = safeDiagnosticMessage(error);
  const formatted = diagnostic === undefined
    ? `[wanex-desktop] ${value.name}: ${value.code}`
    : `[wanex-desktop] ${value.name}: ${value.code}: ${diagnostic}`;
  return diagnostic?.includes("unsupported pre-release store schema") === true
    ? `${formatted}\nThis internal Store is incompatible with this build. Existing data was not reset or migrated. To start separately, set WANEX_DESKTOP_PROFILE_ID to a new profile name; keep the old profile for inspection.`
    : formatted;
}

export function safeDiagnosticMessage(error: unknown): string | undefined {
  if (!(error instanceof Error)) return undefined;
  const message = error.message.trim();
  if (message.length === 0) return undefined;
  return redactDiagnostic(message).slice(0, 512);
}

function redactDiagnostic(message: string): string {
  return message
    .replaceAll(/wanex-[a-z0-9-]+(?:-[a-z0-9-]+)*-proof-[a-z0-9-]+/gi, "<proof-secret>")
    .replaceAll(/\b(Bearer|token|credential|password|secret)[=: ]+[^,;\s)]+/gi, "$1=<redacted>")
    .replaceAll(/(?:https?|wss?):\/\/[^\s)]+/gi, "<endpoint>");
}

export function boundedDesktopError(error: unknown): {
  readonly name: string;
  readonly code: string;
} {
  return {
    name: error instanceof Error ? error.name.slice(0, 128) : "UnknownError",
    code: readErrorCode(error).slice(0, 128),
  };
}

function readErrorCode(error: unknown): string {
  if (
    typeof error === "object" &&
    error !== null &&
    "code" in error &&
    typeof error.code === "string"
  ) {
    return error.code;
  }
  return "assistant_desktop_failed";
}
