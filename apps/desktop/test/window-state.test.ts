import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vite-plus/test";
import {
  DEFAULT_WINDOW_HEIGHT,
  DEFAULT_WINDOW_WIDTH,
  MIN_WINDOW_HEIGHT,
  MIN_WINDOW_WIDTH,
  readDesktopWindowState,
  resolveDesktopWindowBounds,
  sanitizeDesktopWindowState,
  windowStatePath,
  writeDesktopWindowState,
} from "../src/window-state.js";

const tempDirs: string[] = [];

afterEach(async () => {
  for (const dir of tempDirs.splice(0)) {
    await rm(dir, { recursive: true, force: true });
  }
});

describe("Desktop window state persistence", () => {
  it("sanitizes dimensions and rejects malformed payloads", () => {
    expect(sanitizeDesktopWindowState(null)).toBeUndefined();
    expect(sanitizeDesktopWindowState({ width: "bad", height: 800 })).toBeUndefined();
    expect(sanitizeDesktopWindowState({ x: 100.4, y: 50.6, width: 300, height: 200, maximized: true })).toEqual({
      x: 100,
      y: 51,
      width: MIN_WINDOW_WIDTH,
      height: MIN_WINDOW_HEIGHT,
      maximized: true,
    });
  });

  it("restores visible display coordinates and drops off-screen monitor positions", () => {
    const displays = [{ x: 0, y: 0, width: 1440, height: 900 }];
    expect(resolveDesktopWindowBounds(undefined, displays)).toEqual({
      width: DEFAULT_WINDOW_WIDTH,
      height: DEFAULT_WINDOW_HEIGHT,
    });
    expect(
      resolveDesktopWindowBounds({ x: 120, y: 80, width: 1100, height: 760 }, displays),
    ).toEqual({ x: 120, y: 80, width: 1100, height: 760 });
    expect(
      resolveDesktopWindowBounds({ x: 3000, y: 100, width: 1200, height: 800, maximized: true }, displays),
    ).toEqual({ width: 1200, height: 800, maximized: true });
  });

  it("persists and reloads state cleanly while tolerating corrupt files", async () => {
    const dir = await mkdtemp(join(tmpdir(), "wanex-window-state-"));
    tempDirs.push(dir);
    expect(await readDesktopWindowState(dir)).toBeUndefined();
    await writeDesktopWindowState(dir, { x: 48, y: 64, width: 1320, height: 860 });
    expect(await readDesktopWindowState(dir)).toEqual({ x: 48, y: 64, width: 1320, height: 860 });
    await writeFile(windowStatePath(dir), "{not-valid-json", "utf8");
    expect(await readDesktopWindowState(dir)).toBeUndefined();
  });
});
