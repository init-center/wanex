import { deflateSync } from "node:zlib";
import type { MenuItemConstructorOptions } from "electron";
import type { TrayActivitySummary } from "./notifications/bridge.js";

export const DEFAULT_SUMMON_ACCELERATOR = "CommandOrControl+Shift+Space";
export const DEFAULT_QUICK_ASK_ACCELERATOR = "Alt+Shift+Space";
export const DEFAULT_SCREENSHOT_ASK_ACCELERATOR = "CommandOrControl+Shift+X";
export const DEFAULT_NEW_CONVERSATION_ACCELERATOR = "CommandOrControl+N";
export const DEFAULT_SETTINGS_ACCELERATOR = "CommandOrControl+,";
export const DEFAULT_SHORTCUTS_ACCELERATOR = "CommandOrControl+/";

export interface DesktopTrayLabels {
  readonly tooltip: string;
  readonly quickAsk?: string;
  readonly screenshotAsk?: string;
  readonly newChat?: string;
  readonly settings?: string;
  readonly show: string;
  readonly hide: string;
  readonly quit: string;
  readonly formatStatus?: (summary: TrayActivitySummary) => string | undefined;
}

export interface DesktopTrayLike {
  setToolTip(toolTip: string): void;
  setContextMenu(menu: unknown): void;
  setImage?(image: unknown): void;
  on(event: "click", listener: () => void): unknown;
  destroy(): void;
  isDestroyed?(): boolean;
}

export interface DesktopTrayController {
  readonly shortcutRegistered: boolean;
  readonly accelerator: string;
  readonly quickAskShortcutRegistered: boolean;
  readonly screenshotAskShortcutRegistered: boolean;
  refreshMenu(labels?: DesktopTrayLabels): void;
  refreshStatus(summary: TrayActivitySummary): void;
  refreshIcon(image: unknown): void;
  dispose(): void;
}

const CRC32_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let i = 0; i < 256; i++) {
    let c = i;
    for (let k = 0; k < 8; k++) {
      c = (c & 1) !== 0 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    }
    table[i] = c >>> 0;
  }
  return table;
})();

function crc32(bytes: Uint8Array): number {
  let c = 0xffffffff;
  for (let i = 0; i < bytes.length; i++) {
    c = CRC32_TABLE[(c ^ bytes[i]!) & 0xff]! ^ (c >>> 8);
  }
  return (c ^ 0xffffffff) >>> 0;
}

function pngChunk(type: string, data: Uint8Array): Buffer {
  const typeBytes = Buffer.from(type, "ascii");
  const length = Buffer.alloc(4);
  length.writeUInt32BE(data.length, 0);
  const crcInput = Buffer.concat([typeBytes, data]);
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(crcInput), 0);
  return Buffer.concat([length, typeBytes, data, crc]);
}

function encodeRgbaPng(dim: number, raw: Buffer): Buffer {
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(dim, 0);
  ihdr.writeUInt32BE(dim, 4);
  ihdr[8] = 8; // bit depth
  ihdr[9] = 6; // RGBA
  ihdr[10] = 0;
  ihdr[11] = 0;
  ihdr[12] = 0;

  const signature = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);
  return Buffer.concat([
    signature,
    pngChunk("IHDR", ihdr),
    pngChunk("IDAT", deflateSync(raw)),
    pngChunk("IEND", Buffer.alloc(0)),
  ]);
}

/**
 * Picks an OS-appropriate tray icon foreground color.
 * macOS uses pure black with `setTemplateImage(true)` so AppKit tints automatically;
 * Windows/Linux taskbars render raw pixels, so dark taskbars require a light foreground.
 */
export function resolveLunarTrayIconColor(
  platform: NodeJS.Platform,
  shouldUseDarkColors: boolean,
): readonly [number, number, number] {
  if (platform === "darwin") return [0, 0, 0];
  return shouldUseDarkColors ? [245, 245, 244] : [24, 24, 27];
}

/**
 * Generates @1x and @2x tray icon PNG buffers so macOS Retina and Windows/Linux
 * HiDPI displays render crisp tray icons without upscaling blur.
 */
export function createLunarTrayIconRepresentations(
  platform: NodeJS.Platform,
  shouldUseDarkColors: boolean,
): { readonly size1x: number; readonly x1: Buffer; readonly x2: Buffer } {
  const color = resolveLunarTrayIconColor(platform, shouldUseDarkColors);
  const size1x = platform === "darwin" ? 18 : 16;
  return {
    size1x,
    x1: createLunarTrayIconPng(size1x, { color }),
    x2: createLunarTrayIconPng(size1x * 2, { color }),
  };
}

/**
 * Generates an anti-aliased monochrome Lunar crescent PNG buffer in memory.
 * On macOS it is marked as a template image so the menu bar tints it automatically;
 * on Windows/Linux callers pass an OS-theme-contrasting RGB color.
 */
export function createLunarTrayIconPng(
  size = 18,
  options?: { readonly color?: readonly [number, number, number] },
): Buffer {
  const dim = Math.max(16, Math.min(64, Math.round(size)));
  const [r, g, b] = options?.color ?? [0, 0, 0];
  const stride = dim * 4 + 1;
  const raw = Buffer.alloc(stride * dim);
  const cx = (dim - 1) / 2;
  const cy = (dim - 1) / 2;
  const outerR = dim * 0.39;
  const innerCx = cx + dim * 0.16;
  const innerCy = cy - dim * 0.11;
  const innerR = dim * 0.32;

  for (let y = 0; y < dim; y++) {
    const rowOffset = y * stride;
    raw[rowOffset] = 0; // filter: None
    for (let x = 0; x < dim; x++) {
      const distOuter = Math.hypot(x - cx, y - cy);
      const distInner = Math.hypot(x - innerCx, y - innerCy);
      // Smooth 1px edge coverage using signed distance.
      const insideOuter = Math.max(0, Math.min(1, outerR + 0.5 - distOuter));
      const outsideInner = Math.max(0, Math.min(1, distInner - (innerR - 0.5)));
      const alpha = Math.round(insideOuter * outsideInner * 255);
      const px = rowOffset + 1 + x * 4;
      raw[px] = r;
      raw[px + 1] = g;
      raw[px + 2] = b;
      raw[px + 3] = alpha;
    }
  }

  return encodeRgbaPng(dim, raw);
}

const BADGE_DIGITS_3X5: Readonly<Record<string, readonly string[]>> = {
  "1": ["010", "110", "010", "010", "111"],
  "2": ["111", "001", "111", "100", "111"],
  "3": ["111", "001", "111", "001", "111"],
  "4": ["101", "101", "111", "001", "001"],
  "5": ["111", "100", "111", "001", "111"],
  "6": ["111", "100", "111", "101", "111"],
  "7": ["111", "001", "001", "010", "010"],
  "8": ["111", "101", "111", "101", "111"],
  "9": ["111", "101", "111", "001", "111"],
  "+": ["000", "010", "111", "010", "000"],
};

/**
 * Generates an in-memory circular notification overlay PNG for Windows taskbar
 * `BrowserWindow.setOverlayIcon`, keeping unread badge parity with macOS Dock.
 */
export function createTaskbarBadgeOverlayPng(count: number, size = 16): Buffer {
  const dim = Math.max(16, Math.min(32, Math.round(size)));
  const stride = dim * 4 + 1;
  const raw = Buffer.alloc(stride * dim);
  const cx = (dim - 1) / 2;
  const cy = (dim - 1) / 2;
  const radius = dim * 0.46;

  for (let y = 0; y < dim; y++) {
    const rowOffset = y * stride;
    raw[rowOffset] = 0;
    for (let x = 0; x < dim; x++) {
      const dist = Math.hypot(x - cx, y - cy);
      const coverage = Math.max(0, Math.min(1, radius + 0.5 - dist));
      const px = rowOffset + 1 + x * 4;
      raw[px] = 220;
      raw[px + 1] = 38;
      raw[px + 2] = 38;
      raw[px + 3] = Math.round(coverage * 255);
    }
  }

  const label = count > 9 ? "9+" : String(Math.max(1, Math.floor(count)));
  const glyphs = [...label].map((ch) => BADGE_DIGITS_3X5[ch]).filter(Boolean) as readonly (readonly string[])[];
  const scale = dim >= 24 ? 2 : 1;
  const glyphW = 3 * scale;
  const glyphH = 5 * scale;
  const gap = glyphs.length > 1 ? scale : 0;
  const totalW = glyphs.length * glyphW + (glyphs.length - 1) * gap;
  const startX = Math.round((dim - totalW) / 2);
  const startY = Math.round((dim - glyphH) / 2);

  glyphs.forEach((glyph, idx) => {
    const gx0 = startX + idx * (glyphW + gap);
    for (let gy = 0; gy < 5; gy++) {
      const row = glyph[gy]!;
      for (let gx = 0; gx < 3; gx++) {
        if (row[gx] !== "1") continue;
        for (let sy = 0; sy < scale; sy++) {
          for (let sx = 0; sx < scale; sx++) {
            const x = gx0 + gx * scale + sx;
            const y = startY + gy * scale + sy;
            if (x < 0 || x >= dim || y < 0 || y >= dim) continue;
            const px = y * stride + 1 + x * 4;
            raw[px] = 255;
            raw[px + 1] = 255;
            raw[px + 2] = 255;
            raw[px + 3] = 255;
          }
        }
      }
    }
  });

  return encodeRgbaPng(dim, raw);
}

/**
 * Owns the desktop system tray icon and global summon shortcut for interactive sessions.
 * Injected Electron factories are borrowed; created tray & shortcut registration are owned.
 */
export function installDesktopTrayAndShortcut(options: {
  readonly accelerator?: string;
  readonly quickAskAccelerator?: string;
  readonly screenshotAskAccelerator?: string;
  readonly labels: DesktopTrayLabels;
  readonly isWindowVisible: () => boolean;
  readonly createTray: () => DesktopTrayLike;
  readonly buildMenu: (template: MenuItemConstructorOptions[]) => unknown;
  readonly registerShortcut: (accelerator: string, listener: () => void) => boolean;
  readonly unregisterShortcut: (accelerator: string) => void;
  readonly onSummon: (toggleIfFocused: boolean) => void;
  readonly onQuickAsk?: () => void;
  readonly onScreenshotAsk?: () => void;
  readonly onNewConversation?: () => void;
  readonly onOpenSettings?: () => void;
  readonly onHide: () => void;
  readonly onQuit: () => void;
}): DesktopTrayController {
  const accelerator = options.accelerator ?? DEFAULT_SUMMON_ACCELERATOR;
  const quickAskAccelerator = options.quickAskAccelerator ?? DEFAULT_QUICK_ASK_ACCELERATOR;
  const screenshotAskAccelerator =
    options.screenshotAskAccelerator ?? DEFAULT_SCREENSHOT_ASK_ACCELERATOR;
  let currentLabels = options.labels;
  let currentStatus: TrayActivitySummary = { running: 0, waiting: 0, unread: 0 };
  let disposed = false;
  let shortcutRegistered = false;
  let quickAskShortcutRegistered = false;
  let screenshotAskShortcutRegistered = false;

  const tray = options.createTray();
  tray.setToolTip(currentLabels.tooltip);

  const rebuildMenu = (nextLabels?: DesktopTrayLabels): void => {
    if (disposed || tray.isDestroyed?.()) return;
    if (nextLabels !== undefined) {
      currentLabels = nextLabels;
    }
    const statusText = currentLabels.formatStatus?.(currentStatus)?.trim();
    tray.setToolTip(
      statusText && statusText.length > 0
        ? `${currentLabels.tooltip} — ${statusText}`
        : currentLabels.tooltip,
    );
    const visible = options.isWindowVisible();
    const statusItems: MenuItemConstructorOptions[] =
      statusText && statusText.length > 0
        ? [
            { label: statusText, enabled: false },
            { type: "separator" as const },
          ]
        : [];
    const quickItems: MenuItemConstructorOptions[] = [
      ...(options.onQuickAsk && currentLabels.quickAsk
        ? [
            {
              label: currentLabels.quickAsk,
              accelerator: quickAskAccelerator,
              click: () => {
                if (disposed) return;
                options.onQuickAsk?.();
              },
            },
          ]
        : []),
      ...(options.onScreenshotAsk && currentLabels.screenshotAsk
        ? [
            {
              label: currentLabels.screenshotAsk,
              accelerator: screenshotAskAccelerator,
              click: () => {
                if (disposed) return;
                options.onScreenshotAsk?.();
              },
            },
          ]
        : []),
    ];
    const template: MenuItemConstructorOptions[] = [
      ...statusItems,
      ...quickItems,
      ...(quickItems.length > 0 ? [{ type: "separator" as const }] : []),
      ...(options.onNewConversation && currentLabels.newChat
        ? [
            {
              label: currentLabels.newChat,
              click: () => {
                if (disposed) return;
                options.onNewConversation?.();
                rebuildMenu();
              },
            },
          ]
        : []),
      ...(options.onOpenSettings && currentLabels.settings
        ? [
            {
              label: currentLabels.settings,
              click: () => {
                if (disposed) return;
                options.onOpenSettings?.();
                rebuildMenu();
              },
            },
          ]
        : []),
      {
        label: visible ? currentLabels.hide : currentLabels.show,
        accelerator,
        click: () => {
          if (disposed) return;
          if (options.isWindowVisible()) options.onHide();
          else options.onSummon(false);
          rebuildMenu();
        },
      },
      { type: "separator" },
      {
        label: currentLabels.quit,
        click: () => {
          if (!disposed) options.onQuit();
        },
      },
    ];
    tray.setContextMenu(options.buildMenu(template));
  };

  tray.on("click", () => {
    if (disposed) return;
    options.onSummon(false);
    rebuildMenu();
  });

  try {
    shortcutRegistered = options.registerShortcut(accelerator, () => {
      if (disposed) return;
      options.onSummon(true);
      rebuildMenu();
    });
  } catch {
    shortcutRegistered = false;
  }

  if (options.onQuickAsk) {
    try {
      quickAskShortcutRegistered = options.registerShortcut(quickAskAccelerator, () => {
        if (disposed) return;
        options.onQuickAsk?.();
      });
    } catch {
      quickAskShortcutRegistered = false;
    }
  }

  if (options.onScreenshotAsk) {
    try {
      screenshotAskShortcutRegistered = options.registerShortcut(screenshotAskAccelerator, () => {
        if (disposed) return;
        options.onScreenshotAsk?.();
      });
    } catch {
      screenshotAskShortcutRegistered = false;
    }
  }

  rebuildMenu();

  return {
    get shortcutRegistered() {
      return shortcutRegistered;
    },
    accelerator,
    get quickAskShortcutRegistered() {
      return quickAskShortcutRegistered;
    },
    get screenshotAskShortcutRegistered() {
      return screenshotAskShortcutRegistered;
    },
    refreshMenu: rebuildMenu,
    refreshStatus(summary: TrayActivitySummary) {
      if (
        currentStatus.running === summary.running &&
        currentStatus.waiting === summary.waiting &&
        currentStatus.unread === summary.unread
      ) {
        return;
      }
      currentStatus = summary;
      rebuildMenu();
    },
    refreshIcon(image: unknown) {
      if (disposed || tray.isDestroyed?.()) return;
      tray.setImage?.(image);
    },
    dispose() {
      if (disposed) return;
      disposed = true;
      const toUnregister: string[] = [];
      if (shortcutRegistered) {
        shortcutRegistered = false;
        toUnregister.push(accelerator);
      }
      if (quickAskShortcutRegistered) {
        quickAskShortcutRegistered = false;
        toUnregister.push(quickAskAccelerator);
      }
      if (screenshotAskShortcutRegistered) {
        screenshotAskShortcutRegistered = false;
        toUnregister.push(screenshotAskAccelerator);
      }
      for (const accel of toUnregister) {
        try {
          options.unregisterShortcut(accel);
        } catch {
          // Best-effort cleanup on shutdown.
        }
      }
      if (!tray.isDestroyed?.()) {
        try {
          tray.destroy();
        } catch {
          // Best-effort cleanup on shutdown.
        }
      }
    },
  };
}
