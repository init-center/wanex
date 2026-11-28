import { execFile as nodeExecFile } from "node:child_process";
import { mkdtemp as nodeMkdtemp, readFile as nodeReadFile, rm as nodeRm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { promisify } from "node:util";
import { MAX_CONVERSATION_ATTACHMENT_BYTES } from "@wanex/assistant-ui/client/contracts";
import type { DesktopScreenCaptureResult } from "./bridge.js";

const execFileAsync = promisify(nodeExecFile);

export const MACOS_SCREEN_CAPTURE_BIN = "/usr/sbin/screencapture";
export const MACOS_SCREEN_PERMISSION_URL =
  "x-apple.systempreferences:com.apple.preference.security?Privacy_ScreenCapture";

export type RegionOverlayCaptureOutcome =
  | Uint8Array
  | null
  | { readonly kind: "captured"; readonly bytes: Uint8Array }
  | { readonly kind: "cancelled" }
  | { readonly kind: "unavailable" };

export interface CaptureScreenRegionOptions {
  readonly platform?: NodeJS.Platform;
  readonly getMediaAccessStatus?: (mediaType: "screen") => string;
  readonly execFile?: (
    file: string,
    args: readonly string[],
  ) => Promise<{ readonly stdout: string; readonly stderr: string }>;
  readonly mkdtemp?: (prefix: string) => Promise<string>;
  readonly readFile?: (path: string) => Promise<Buffer | Uint8Array>;
  readonly rm?: (path: string, options: { recursive: boolean; force: boolean }) => Promise<void>;
  readonly captureRegionOverlay?: () => Promise<RegionOverlayCaptureOutcome>;
  readonly captureFallback?: () => Promise<Uint8Array | null>;
  readonly maxBytes?: number;
  readonly now?: () => Date;
}

export function formatScreenshotFilename(now: Date = new Date()): string {
  const pad = (n: number) => String(n).padStart(2, "0");
  const date = `${now.getFullYear()}${pad(now.getMonth() + 1)}${pad(now.getDate())}`;
  const time = `${pad(now.getHours())}${pad(now.getMinutes())}${pad(now.getSeconds())}`;
  return `screenshot-${date}-${time}.png`;
}

function isErrnoNotFound(error: unknown): boolean {
  return (
    typeof error === "object" &&
    error !== null &&
    "code" in error &&
    (error as { code?: unknown }).code === "ENOENT"
  );
}

/**
 * Captures a user-selected region (macOS native interactive `screencapture -i -x`)
 * or interactive per-display overlay (with explicit fallback when overlay is unavailable)
 * on Windows/Linux, returning bounded PNG bytes. Owned temp directories are always deleted.
 */
export async function captureScreenRegion(
  options: CaptureScreenRegionOptions = {},
): Promise<DesktopScreenCaptureResult> {
  const platform = options.platform ?? process.platform;
  const maxBytes = options.maxBytes ?? MAX_CONVERSATION_ATTACHMENT_BYTES;
  const filename = formatScreenshotFilename((options.now ?? (() => new Date()))());

  if (platform === "darwin") {
    const initialAccessStatus = options.getMediaAccessStatus?.("screen");
    if (initialAccessStatus === "restricted") {
      return {
        kind: "permission_denied",
        message: "Screen Recording permission is restricted by macOS policy.",
      };
    }

    const mkdtempImpl = options.mkdtemp ?? nodeMkdtemp;
    const readFileImpl = options.readFile ?? nodeReadFile;
    const rmImpl = options.rm ?? nodeRm;
    const execImpl =
      options.execFile ??
      ((file: string, args: readonly string[]) => execFileAsync(file, [...args]));

    let tempDir: string | undefined;
    try {
      tempDir = await mkdtempImpl(join(tmpdir(), "wanex-capture-"));
      const targetPath = join(tempDir, "capture.png");

      let execFailed = false;
      let execStderr = "";
      try {
        const out = await execImpl(MACOS_SCREEN_CAPTURE_BIN, ["-i", "-x", targetPath]);
        execStderr = out.stderr ?? "";
      } catch (error) {
        execFailed = true;
        const detail = error instanceof Error ? error.message : String(error);
        if (detail.includes("ENOENT")) {
          return {
            kind: "failed",
            message: "System screencapture utility is unavailable.",
          };
        }
        execStderr =
          typeof error === "object" &&
          error !== null &&
          "stderr" in error &&
          typeof (error as { stderr?: unknown }).stderr === "string"
            ? (error as { stderr: string }).stderr
            : detail;
      }

      let raw: Buffer | Uint8Array;
      try {
        raw = await readFileImpl(targetPath);
      } catch (error) {
        if (isErrnoNotFound(error)) {
          // Re-query macOS permission status after screencapture finishes so a first-run
          // "not-determined" -> "denied" denial is reported accurately instead of "cancelled".
          const postAccessStatus = options.getMediaAccessStatus?.("screen") ?? initialAccessStatus;
          const looksLikePermissionFailure =
            (postAccessStatus === "denied" || postAccessStatus === "restricted") &&
            (execFailed || /could not create image|not permitted|permission/i.test(execStderr));
          if (looksLikePermissionFailure) {
            return {
              kind: "permission_denied",
              message: "Screen Recording permission is required to capture the screen.",
            };
          }
          return { kind: "cancelled" };
        }
        return {
          kind: "failed",
          message: error instanceof Error ? error.message : "Failed to read captured screenshot.",
        };
      }

      if (raw.byteLength === 0) {
        return { kind: "cancelled" };
      }
      if (raw.byteLength > maxBytes) {
        return {
          kind: "failed",
          message: `Screenshot exceeds maximum attachment size of ${maxBytes} bytes.`,
        };
      }

      return {
        kind: "captured",
        bytes: raw instanceof Uint8Array ? new Uint8Array(raw.buffer, raw.byteOffset, raw.byteLength).slice() : new Uint8Array(raw),
        mediaType: "image/png",
        filename,
      };
    } catch (error) {
      return {
        kind: "failed",
        message: error instanceof Error ? error.message : "Screen capture failed.",
      };
    } finally {
      if (tempDir !== undefined) {
        await rmImpl(tempDir, { recursive: true, force: true }).catch(() => {});
      }
    }
  }

  if (options.captureRegionOverlay === undefined && options.captureFallback === undefined) {
    return {
      kind: "failed",
      message: "Screen capture is unavailable on this platform.",
    };
  }

  try {
    let raw: Uint8Array | null = null;
    if (options.captureRegionOverlay !== undefined) {
      const outcome = await options.captureRegionOverlay();
      if (outcome === null) {
        return { kind: "cancelled" };
      }
      if (outcome instanceof Uint8Array) {
        raw = outcome;
      } else if (outcome.kind === "cancelled") {
        return { kind: "cancelled" };
      } else if (outcome.kind === "captured") {
        raw = outcome.bytes;
      } else {
        // Explicit "unavailable": fall back to full-screen capture only when overlay could not start.
        if (options.captureFallback === undefined) {
          return { kind: "failed", message: "Interactive region capture is unavailable." };
        }
        raw = await options.captureFallback();
      }
    } else if (options.captureFallback !== undefined) {
      raw = await options.captureFallback();
    }

    if (raw === null || raw.byteLength === 0) {
      return { kind: "cancelled" };
    }
    if (raw.byteLength > maxBytes) {
      return {
        kind: "failed",
        message: `Screenshot exceeds maximum attachment size of ${maxBytes} bytes.`,
      };
    }
    return {
      kind: "captured",
      bytes: new Uint8Array(raw.buffer, raw.byteOffset, raw.byteLength).slice(),
      mediaType: "image/png",
      filename,
    };
  } catch (error) {
    return {
      kind: "failed",
      message: error instanceof Error ? error.message : "Screen capture failed.",
    };
  }
}
