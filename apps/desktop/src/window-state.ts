import { readFile, rename, writeFile } from "node:fs/promises";
import { join } from "node:path";

export interface DesktopWindowBounds {
  readonly x?: number;
  readonly y?: number;
  readonly width: number;
  readonly height: number;
  readonly maximized?: boolean;
}

export interface DisplayWorkArea {
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
}

export const DEFAULT_WINDOW_WIDTH = 1280;
export const DEFAULT_WINDOW_HEIGHT = 800;
export const MIN_WINDOW_WIDTH = 760;
export const MIN_WINDOW_HEIGHT = 560;
const MAX_WINDOW_DIMENSION = 16_384;
const WINDOW_STATE_FILE = "window-state.json";

export function windowStatePath(userDataDir: string): string {
  return join(userDataDir, WINDOW_STATE_FILE);
}

export function sanitizeDesktopWindowState(value: unknown): DesktopWindowBounds | undefined {
  if (typeof value !== "object" || value === null || Array.isArray(value)) return undefined;
  const record = value as Record<string, unknown>;
  const width = record.width;
  const height = record.height;
  if (
    typeof width !== "number" ||
    typeof height !== "number" ||
    !Number.isFinite(width) ||
    !Number.isFinite(height)
  ) {
    return undefined;
  }
  const clampedWidth = Math.round(Math.max(MIN_WINDOW_WIDTH, Math.min(MAX_WINDOW_DIMENSION, width)));
  const clampedHeight = Math.round(Math.max(MIN_WINDOW_HEIGHT, Math.min(MAX_WINDOW_DIMENSION, height)));
  const hasPosition =
    typeof record.x === "number" &&
    typeof record.y === "number" &&
    Number.isFinite(record.x) &&
    Number.isFinite(record.y);
  return {
    width: clampedWidth,
    height: clampedHeight,
    ...(hasPosition ? { x: Math.round(record.x as number), y: Math.round(record.y as number) } : {}),
    ...(record.maximized === true ? { maximized: true } : {}),
  };
}

/**
 * Resolves saved window bounds against currently connected display work areas.
 * Drops off-screen coordinates if monitors changed, and clamps size to the target display.
 */
export function resolveDesktopWindowBounds(
  saved: DesktopWindowBounds | undefined,
  displays: readonly DisplayWorkArea[],
): DesktopWindowBounds {
  const fallback: DesktopWindowBounds = {
    width: DEFAULT_WINDOW_WIDTH,
    height: DEFAULT_WINDOW_HEIGHT,
  };
  if (saved === undefined) return fallback;
  if (displays.length === 0) return saved;
  if (saved.x === undefined || saved.y === undefined) {
    const primary = displays[0]!;
    return {
      width: Math.min(saved.width, Math.max(MIN_WINDOW_WIDTH, primary.width)),
      height: Math.min(saved.height, Math.max(MIN_WINDOW_HEIGHT, primary.height)),
      ...(saved.maximized ? { maximized: true } : {}),
    };
  }
  const matched = displays.find((area) => {
    const overlapX = Math.min(saved.x! + saved.width, area.x + area.width) - Math.max(saved.x!, area.x);
    const overlapY = Math.min(saved.y! + saved.height, area.y + area.height) - Math.max(saved.y!, area.y);
    return overlapX >= 120 && overlapY >= 80;
  });
  if (matched === undefined) {
    const primary = displays[0]!;
    return {
      width: Math.min(saved.width, Math.max(MIN_WINDOW_WIDTH, primary.width)),
      height: Math.min(saved.height, Math.max(MIN_WINDOW_HEIGHT, primary.height)),
      ...(saved.maximized ? { maximized: true } : {}),
    };
  }
  const width = Math.min(saved.width, Math.max(MIN_WINDOW_WIDTH, matched.width));
  const height = Math.min(saved.height, Math.max(MIN_WINDOW_HEIGHT, matched.height));
  const x = Math.max(matched.x, Math.min(saved.x, matched.x + matched.width - Math.min(width, 200)));
  const y = Math.max(matched.y, Math.min(saved.y, matched.y + matched.height - Math.min(height, 120)));
  return {
    x,
    y,
    width,
    height,
    ...(saved.maximized ? { maximized: true } : {}),
  };
}

export async function readDesktopWindowState(
  userDataDir: string,
): Promise<DesktopWindowBounds | undefined> {
  try {
    const raw = await readFile(windowStatePath(userDataDir), "utf8");
    return sanitizeDesktopWindowState(JSON.parse(raw));
  } catch {
    return undefined;
  }
}

export async function writeDesktopWindowState(
  userDataDir: string,
  state: DesktopWindowBounds,
): Promise<void> {
  const sanitized = sanitizeDesktopWindowState(state);
  if (sanitized === undefined) return;
  const target = windowStatePath(userDataDir);
  const temporary = `${target}.${process.pid}.tmp`;
  try {
    await writeFile(temporary, `${JSON.stringify(sanitized)}\n`, "utf8");
    await rename(temporary, target);
  } catch {
    // Window geometry persistence is best-effort and must never interrupt shutdown.
  }
}
