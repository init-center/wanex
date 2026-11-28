import { randomUUID } from "node:crypto";
import {
  assertOwnedMainFrame,
  isOwnedMainFrameWebContents,
  type IpcSenderEvent,
} from "../ipc-guard.js";
import {
  DESKTOP_CARDS_IPC,
  MAX_DESKTOP_CARD_POPOUTS,
  isDesktopCardPopoutTarget,
  isDesktopCardWindowId,
  type DesktopCardPopoutState,
  type DesktopCardPopoutTarget,
} from "./bridge.js";

export interface DesktopCardPopoutWindowHandle {
  readonly webContents: unknown;
  isDestroyed(): boolean;
  isMinimized(): boolean;
  restore(): void;
  show(): void;
  focus(): void;
  close(): void;
  setAlwaysOnTop(flag: boolean): void;
  isPointerInside?: () => boolean;
  onClosed(listener: () => void): void;
  load?: () => Promise<void>;
}

export interface DesktopCardIpcMain {
  handle(
    channel: string,
    listener: (event: IpcSenderEvent, ...args: unknown[]) => Promise<unknown>,
  ): void;
  removeHandler(channel: string): void;
}

interface PopoutEntry {
  readonly windowId: string;
  readonly dedupeKey: string;
  readonly target: DesktopCardPopoutTarget;
  readonly window: DesktopCardPopoutWindowHandle;
  alwaysOnTop: boolean;
}

export interface DesktopCardPopoutManager {
  open(target: DesktopCardPopoutTarget): Promise<DesktopCardPopoutState>;
  read(windowId: string, sender: unknown): DesktopCardPopoutState | null;
  setAlwaysOnTop(
    windowId: string,
    alwaysOnTop: boolean,
    sender: unknown,
  ): DesktopCardPopoutState | null;
  isPointerInside(windowId: string, sender: unknown): boolean;
  returnToApp(windowId: string, sender: unknown): boolean;
  close(windowId: string, sender: unknown): void;
  closeForSession(sessionId: string): number;
  closeAll(): void;
  listOpen(): readonly DesktopCardPopoutState[];
  ownsWebContents(candidate: unknown): boolean;
}

export function createDesktopCardPopoutManager(options: {
  readonly createWindow: (
    windowId: string,
    target: DesktopCardPopoutTarget,
  ) => Promise<DesktopCardPopoutWindowHandle> | DesktopCardPopoutWindowHandle;
  readonly onReturnToApp?: (target: DesktopCardPopoutTarget) => void;
  readonly maxWindows?: number;
  readonly generateId?: () => string;
}): DesktopCardPopoutManager {
  const maxWindows = options.maxWindows ?? MAX_DESKTOP_CARD_POPOUTS;
  const generateId = options.generateId ?? (() => `card-${randomUUID()}`);
  const byId = new Map<string, PopoutEntry>();
  const byKey = new Map<string, string>();
  const pending = new Map<string, Promise<DesktopCardPopoutState>>();

  function pruneDestroyed(): void {
    for (const [id, entry] of byId) {
      if (entry.window.isDestroyed()) {
        byId.delete(id);
        if (byKey.get(entry.dedupeKey) === id) byKey.delete(entry.dedupeKey);
      }
    }
  }

  function stateOf(entry: PopoutEntry): DesktopCardPopoutState {
    return {
      windowId: entry.windowId,
      target: entry.target,
      alwaysOnTop: entry.alwaysOnTop,
    };
  }

  return {
    async open(target) {
      if (!isDesktopCardPopoutTarget(target)) {
        throw new Error("Invalid detached card target");
      }
      pruneDestroyed();
      const dedupeKey = `${target.sessionId}:${target.resourceId}:${target.sha256}`;
      const existingId = byKey.get(dedupeKey);
      if (existingId !== undefined) {
        const existing = byId.get(existingId);
        if (existing && !existing.window.isDestroyed()) {
          if (existing.window.isMinimized()) existing.window.restore();
          existing.window.show();
          existing.window.focus();
          return stateOf(existing);
        }
        byKey.delete(dedupeKey);
      }
      const inFlight = pending.get(dedupeKey);
      if (inFlight !== undefined) {
        return await inFlight;
      }
      if (byId.size + pending.size >= maxWindows) {
        throw new Error(`Maximum of ${maxWindows} detached card windows reached`);
      }

      const task = (async () => {
        const windowId = generateId();
        const win = await options.createWindow(windowId, target);
        const entry: PopoutEntry = {
          windowId,
          dedupeKey,
          target,
          window: win,
          alwaysOnTop: false,
        };
        byId.set(windowId, entry);
        byKey.set(dedupeKey, windowId);
        win.onClosed(() => {
          byId.delete(windowId);
          if (byKey.get(dedupeKey) === windowId) byKey.delete(dedupeKey);
        });
        try {
          await win.load?.();
        } catch (error) {
          byId.delete(windowId);
          if (byKey.get(dedupeKey) === windowId) byKey.delete(dedupeKey);
          if (!win.isDestroyed()) {
            try {
              win.close();
            } catch {
              // Best-effort cleanup of a failed popout window.
            }
          }
          throw error;
        }
        return stateOf(entry);
      })();
      pending.set(dedupeKey, task);
      try {
        return await task;
      } finally {
        if (pending.get(dedupeKey) === task) pending.delete(dedupeKey);
      }
    },

    read(windowId, sender) {
      pruneDestroyed();
      if (!isDesktopCardWindowId(windowId)) return null;
      const entry = byId.get(windowId);
      if (!entry || entry.window.webContents !== sender) return null;
      return stateOf(entry);
    },

    setAlwaysOnTop(windowId, alwaysOnTop, sender) {
      pruneDestroyed();
      if (!isDesktopCardWindowId(windowId) || typeof alwaysOnTop !== "boolean") return null;
      const entry = byId.get(windowId);
      if (!entry || entry.window.webContents !== sender) return null;
      entry.alwaysOnTop = alwaysOnTop;
      entry.window.setAlwaysOnTop(alwaysOnTop);
      return stateOf(entry);
    },

    isPointerInside(windowId, sender) {
      pruneDestroyed();
      if (!isDesktopCardWindowId(windowId)) return false;
      const entry = byId.get(windowId);
      if (!entry || entry.window.webContents !== sender) return false;
      return entry.window.isPointerInside?.() ?? false;
    },

    returnToApp(windowId, sender) {
      pruneDestroyed();
      if (!isDesktopCardWindowId(windowId)) return false;
      const entry = byId.get(windowId);
      if (!entry || entry.window.webContents !== sender) return false;
      byId.delete(windowId);
      if (byKey.get(entry.dedupeKey) === windowId) byKey.delete(entry.dedupeKey);
      if (!entry.window.isDestroyed()) entry.window.close();
      options.onReturnToApp?.(entry.target);
      return true;
    },

    close(windowId, sender) {
      pruneDestroyed();
      if (!isDesktopCardWindowId(windowId)) return;
      const entry = byId.get(windowId);
      if (!entry || entry.window.webContents !== sender) return;
      byId.delete(windowId);
      if (byKey.get(entry.dedupeKey) === windowId) byKey.delete(entry.dedupeKey);
      if (!entry.window.isDestroyed()) entry.window.close();
    },

    closeForSession(sessionId) {
      pruneDestroyed();
      let closed = 0;
      for (const [id, entry] of [...byId.entries()]) {
        if (entry.target.sessionId !== sessionId) continue;
        byId.delete(id);
        if (byKey.get(entry.dedupeKey) === id) byKey.delete(entry.dedupeKey);
        if (!entry.window.isDestroyed()) entry.window.close();
        closed += 1;
      }
      return closed;
    },

    closeAll() {
      for (const [id, entry] of [...byId.entries()]) {
        byId.delete(id);
        if (byKey.get(entry.dedupeKey) === id) byKey.delete(entry.dedupeKey);
        if (!entry.window.isDestroyed()) entry.window.close();
      }
    },

    listOpen() {
      pruneDestroyed();
      return [...byId.values()].map(stateOf);
    },

    ownsWebContents(candidate) {
      pruneDestroyed();
      if (candidate === undefined) return false;
      for (const entry of byId.values()) {
        if (!entry.window.isDestroyed() && entry.window.webContents === candidate) {
          return true;
        }
      }
      return false;
    },
  };
}

export function installDesktopCardsIpc(options: {
  readonly ipcMain: DesktopCardIpcMain;
  readonly manager: DesktopCardPopoutManager;
  readonly getMainWindow: () => { readonly webContents: unknown; isDestroyed(): boolean } | undefined;
}): () => void {
  options.ipcMain.handle(DESKTOP_CARDS_IPC.open, async (event, target) => {
    assertOwnedMainFrame(options.getMainWindow(), event, "Unauthorized detached card IPC sender");
    if (!isDesktopCardPopoutTarget(target)) {
      throw new Error("Invalid detached card target");
    }
    return await options.manager.open(target);
  });

  options.ipcMain.handle(DESKTOP_CARDS_IPC.read, async (event, windowId) => {
    if (!isOwnedMainFrameWebContents(event.sender, event)) return null;
    return options.manager.read(String(windowId ?? ""), event.sender);
  });

  options.ipcMain.handle(DESKTOP_CARDS_IPC.setAlwaysOnTop, async (event, windowId, pinned) => {
    if (!isOwnedMainFrameWebContents(event.sender, event)) return null;
    return options.manager.setAlwaysOnTop(
      String(windowId ?? ""),
      pinned === true,
      event.sender,
    );
  });

  options.ipcMain.handle(DESKTOP_CARDS_IPC.isPointerInside, async (event, windowId) => {
    if (!isOwnedMainFrameWebContents(event.sender, event)) return false;
    return options.manager.isPointerInside(String(windowId ?? ""), event.sender);
  });

  options.ipcMain.handle(DESKTOP_CARDS_IPC.returnToApp, async (event, windowId) => {
    if (!isOwnedMainFrameWebContents(event.sender, event)) return;
    options.manager.returnToApp(String(windowId ?? ""), event.sender);
  });

  options.ipcMain.handle(DESKTOP_CARDS_IPC.close, async (event, windowId) => {
    if (!isOwnedMainFrameWebContents(event.sender, event)) return;
    options.manager.close(String(windowId ?? ""), event.sender);
  });

  options.ipcMain.handle(DESKTOP_CARDS_IPC.closeForSession, async (event, sessionId) => {
    assertOwnedMainFrame(options.getMainWindow(), event, "Unauthorized detached card IPC sender");
    if (typeof sessionId !== "string" || sessionId.trim().length === 0) return;
    options.manager.closeForSession(sessionId.trim());
  });

  return () => {
    for (const channel of Object.values(DESKTOP_CARDS_IPC)) {
      options.ipcMain.removeHandler(channel);
    }
  };
}
