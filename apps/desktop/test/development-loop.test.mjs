import { describe, it, expect, vi } from "vite-plus/test";
import { join } from "node:path";
import { createDesktopDevelopment } from "../src/development-runtime.js";
import { createDevelopmentLoop } from "../scripts/development-loop.mjs";

function deferred() {
  let resolve;
  const promise = new Promise(done => { resolve = done; });
  return { promise, resolve };
}

function fixture(overrides = {}) {
  const events = [], children = [];
  let sequence = 0;
  const build = vi.fn(async () => {
    const id = ++sequence;
    events.push(`build:${id}`);
    return { id, close: async () => { events.push(`dispose:${id}`); } };
  });
  const launch = vi.fn(async artifact => {
    events.push(`launch:${artifact.id}`);
    const done = deferred();
    const process = { exited: done.promise, close: vi.fn(async () => { events.push(`stop:${artifact.id}`); done.resolve({ code: 0 }); }) };
    children.push({ ...process, exit: done.resolve });
    return process;
  });
  const onError = vi.fn(), onClose = vi.fn();
  return { events, children, build, launch, onError, onClose, loop: createDevelopmentLoop({ build, launch, onError, onClose, ...overrides }) };
}

describe("Desktop development ownership", () => {
  it("uses explicit development options and rejects invalid launch inputs", () => {
    const root = process.cwd();
    const development = createDesktopDevelopment(root, { userDataPath: root, port: "0" });
    expect(development.userDataPath).toBe(root);
    expect(development.profileId).toBe("development");
    expect(createDesktopDevelopment(root).userDataPath).toBe(join(root, "target/development/desktop/profile"));
    expect(() => createDesktopDevelopment(root, { userDataPath: "relative" })).toThrow("absolute path");
    expect(() => createDesktopDevelopment(root, { port: "65536" })).toThrow("port is invalid");
  });

  it("builds successfully before stopping the old app and serializes the replacement", async () => {
    const f = fixture();
    await f.loop.rebuild(); await f.loop.rebuild();
    expect(f.events).toEqual(["build:1", "launch:1", "build:2", "stop:1", "dispose:1", "launch:2"]);
    expect(f.onClose).not.toHaveBeenCalled();
    await f.loop.close();
    expect(f.events.slice(-2)).toEqual(["stop:2", "dispose:2"]);
  });

  it("leaves the current app alive on a compile error and recovers on the next save", async () => {
    const f = fixture();
    await f.loop.rebuild();
    f.build.mockRejectedValueOnce(new Error("syntax error"));
    await f.loop.rebuild();
    expect(f.children[0].close).not.toHaveBeenCalled();
    expect(f.onError).toHaveBeenCalledOnce();
    await f.loop.rebuild();
    expect(f.launch).toHaveBeenCalledTimes(2);
    await f.loop.close();
  });

  it("coalesces saves during a build without launching a stale artifact", async () => {
    const gate = deferred();
    const dispose = vi.fn(async () => {});
    const f = fixture();
    f.build.mockImplementationOnce(() => gate.promise);
    const first = f.loop.rebuild();
    void f.loop.rebuild(); void f.loop.rebuild();
    gate.resolve({ id: "stale", close: dispose });
    await first;
    expect(dispose).toHaveBeenCalledOnce();
    expect(f.launch).toHaveBeenCalledOnce();
    expect(f.children).toHaveLength(1);
    await f.loop.close();
  });

  it("joins an in-flight build during shutdown without launching Electron", async () => {
    const gate = deferred(), dispose = vi.fn(async () => {});
    const f = fixture({ build: () => gate.promise });
    void f.loop.rebuild();
    const closed = f.loop.close();
    gate.resolve({ close: dispose });
    await closed;
    expect(dispose).toHaveBeenCalledOnce();
    expect(f.launch).not.toHaveBeenCalled();
    await f.loop.rebuild();
    expect(f.launch).not.toHaveBeenCalled();
  });

  it("does not launch another owner when the previous process cannot stop", async () => {
    const f = fixture();
    await f.loop.rebuild();
    f.children[0].close.mockRejectedValueOnce(new Error("shutdown failed"));
    await f.loop.rebuild();
    expect(f.launch).toHaveBeenCalledOnce();
    expect(f.onClose).toHaveBeenCalledWith(expect.objectContaining({ message: "shutdown failed" }));
    await f.loop.close();
  });

  it("joins the same shutdown when signal cleanup and the owner both close", async () => {
    const f = fixture(), gate = deferred();
    await f.loop.rebuild();
    f.children[0].close.mockImplementationOnce(() => gate.promise);
    const first = f.loop.close(), second = f.loop.close();
    expect(first).toBe(second);
    await Promise.resolve();
    expect(f.events).not.toContain("dispose:1");
    gate.resolve();
    await Promise.all([first, second]);
    expect(f.children[0].close).toHaveBeenCalledOnce();
    expect(f.events).toContain("dispose:1");
  });

  it("ends development on an unexpected nonzero Electron exit", async () => {
    const f = fixture();
    await f.loop.rebuild();
    f.children[0].exit({ code: 1 });
    await Promise.resolve();
    expect(f.onClose).toHaveBeenCalledWith(expect.objectContaining({ message: "Electron exited with 1" }));
    await f.loop.close();
  });
});
