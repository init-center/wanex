import { EventEmitter } from "node:events";
import type { BrowserWindow } from "electron";
import { beforeEach, expect, it, vi } from "vite-plus/test";
const state = vi.hoisted(() => ({
  handlers: new Map<string, unknown>(),
  owners: [] as {
    dispose: ReturnType<typeof vi.fn>;
    reset: ReturnType<typeof vi.fn>;
    request: ReturnType<typeof vi.fn>;
  }[],
}));
vi.mock("electron", () => ({
  app: {},
  dialog: {},
  shell: { showItemInFolder: vi.fn() },
  ipcMain: {
    handle: (name: string, fn: unknown) => {
      if (state.handlers.has(name)) throw new Error("duplicate handler");
      state.handlers.set(name, fn);
    },
    removeHandler: (name: string) => state.handlers.delete(name),
  },
}));
vi.mock("../src/workbench/owner.js", () => ({
  createWorkbenchOwner: () => {
    const owner = { dispose: vi.fn(), reset: vi.fn(), request: vi.fn() };
    state.owners.push(owner);
    return owner;
  },
}));
import { installWorkbenchIpc } from "../src/workbench/ipc.js";
function fixture() {
  let dead = false;
  const contents = Object.assign(new EventEmitter(), { isDestroyed: () => dead });
  const window = Object.assign(new EventEmitter(), { isDestroyed: () => dead });
  Object.defineProperty(window, "webContents", {
    get() {
      if (dead) throw new TypeError("Object has been destroyed");
      return contents;
    },
  });
  return {
    contents,
    window: window as unknown as BrowserWindow,
    close() {
      dead = true;
      window.emit("closed");
    },
  };
}
const options = { environment: {}, canOpenNativeDialog: false };
beforeEach(() => {
  state.handlers.clear();
  state.owners.length = 0;
});
it("releases window IPC on close and stale cleanup cannot detach its replacement", () => {
  const first = fixture(),
    dispose = installWorkbenchIpc(first.window, "http://local.test", options);
  first.contents.emit("render-process-gone");
  expect(state.owners[0]!.reset).toHaveBeenCalledOnce();
  first.close();
  expect(state.handlers.size).toBe(0);
  expect(state.owners[0]!.dispose).toHaveBeenCalledOnce();
  const second = fixture(),
    release = installWorkbenchIpc(second.window, "http://local.test", options);
  dispose();
  dispose();
  expect(state.handlers.size).toBe(1);
  expect(first.contents.listenerCount("render-process-gone")).toBe(0);
  release();
  release();
  second.close();
  expect(state.handlers.size).toBe(0);
  expect(state.owners[1]!.dispose).toHaveBeenCalledOnce();
});
it("still disposes the workbench owner if listener cleanup throws", () => {
  const f = fixture(),
    dispose = installWorkbenchIpc(f.window, "http://local.test", options);
  vi.spyOn(f.window, "removeListener").mockImplementation(() => {
    throw new Error("detach failed");
  });
  expect(dispose).toThrow("detach failed");
  expect(state.owners[0]!.dispose).toHaveBeenCalledOnce();
  expect(state.handlers.size).toBe(0);
  expect(dispose).not.toThrow();
});
