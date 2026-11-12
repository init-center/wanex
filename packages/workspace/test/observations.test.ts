import { realpath, mkdtemp, mkdir, writeFile, readFile, rm, symlink, unlink } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { afterEach, expect, it } from "vite-plus/test";
import { NativeExecutionEnvironment } from "@wanex/runtime/execution";
import { captureWorkspaceInventory, compareWorkspaceInventories } from "../src/observations/index.js";

const close: (() => Promise<void>)[] = [];
afterEach(async () => { while (close.length) await close.pop()!(); });
async function setup() {
  const root = await realpath(await mkdtemp(join(tmpdir(), "wanex-observation-")));
  close.push(() => rm(root, { recursive: true, force: true }));
  const environment = new NativeExecutionEnvironment({ environmentId: "observation-test", strategy: { kind: "direct" } });
  close.push(() => environment.close());
  const scope = await environment.bind({ scopeId: "observe", fileSystemRoots: [{ id: "root", path: root }], policy: {
    revision: 1, filesystem: { roots: [{ id: "root", effects: ["read"] }], maxReadBytes: 4 * 1024 * 1024, maxDirectoryEntries: 4096 },
    process: { oneShot: true, managed: false, cleanup: "runtime_process_tree", environmentVariables: [] }, network: "unrestricted", isolation: "none", pty: false,
  } });
  close.push(() => scope.close());
  const capture = (limits?: Parameters<typeof captureWorkspaceInventory>[0]["limits"], previousPaths?: readonly string[]) => captureWorkspaceInventory({ root, fileSystem: scope.fileSystem, process: scope.process, ...(limits ? { limits } : {}), ...(previousPaths ? { previousPaths } : {}) });
  const git = (...args: string[]) => promisify(execFile)("git", ["-C", root, ...args]);
  return { root, capture, git };
}
it("compares actual content including untracked files, removals and revert-to-baseline", async () => {
  const { root, capture } = await setup();
  await writeFile(join(root, "existing.md"), "Dirty before turn");
  await writeFile(join(root, "gone.md"), "Original");
  await mkdir(join(root, ".wanex", "locks"), { recursive: true });
  await writeFile(join(root, ".wanex", "locks", "mutation.lock"), "internal");
  await writeFile(join(root, ".wanex", "task-profile.json"), "{}");
  const before = await capture();
  expect(before.files.map(file => file.path)).toContain(".wanex/task-profile.json");
  expect(before.files.map(file => file.path)).not.toContain(".wanex/locks/mutation.lock");
  await writeFile(join(root, "report.md"), "# Report");
  await writeFile(join(root, "existing.md"), "New content");
  await unlink(join(root, "gone.md"));
  let after = await capture(undefined, before.files.map(file => file.path));
  expect(compareWorkspaceInventories(before, after).map(({ path, kind }) => [path, kind])).toEqual([["existing.md", "update"], ["gone.md", "delete"], ["report.md", "create"]]);
  await writeFile(join(root, "existing.md"), "Dirty before turn");
  after = await capture(undefined, before.files.map(file => file.path));
  expect(compareWorkspaceInventories(before, after).map(file => file.path)).toEqual(["gone.md", "report.md"]);
});
it("Git enumerates scoped dirty and untracked content without modifying index or running filters", async () => {
  const { root, capture, git } = await setup();
  await git("init"); await writeFile(join(root, ".gitignore"), "ignored/\n");
  await writeFile(join(root, "tracked.txt"), "staged"); await git("add", ".");
  await writeFile(join(root, "tracked.txt"), "preexisting dirty");
  await writeFile(join(root, "untracked.md"), "preexisting untracked");
  await mkdir(join(root, "ignored")); await writeFile(join(root, "ignored", "large.txt"), "ignored");
  await git("config", "filter.test.clean", "touch FILTER_EXECUTED");
  await writeFile(join(root, ".gitattributes"), "*.txt filter=test\n");
  const index = await readFile(join(root, ".git/index"));
  const before = await capture();
  expect(before.source).toBe("git"); expect(before.partial).toBe(false);
  await writeFile(join(root, "script.md"), "created by script");
  const after = await capture();
  expect(compareWorkspaceInventories(before, after).map(file => file.path)).toEqual(["script.md"]);
  expect(await readFile(join(root, ".git/index"))).toEqual(index);
  await expect(readFile(join(root, "FILTER_EXECUTED"))).rejects.toThrow();
});
it("non-Git task directories ignore parent Git and skip symlinks and internal ownership files", async () => {
  const { root, capture, git } = await setup();
  await git("init"); await mkdir(join(root, "task")); await writeFile(join(root, "task", "report.md"), "report");
  await writeFile(join(root, "secret.txt"), "secret"); await symlink(join(root, "secret.txt"), join(root, "task", "link"));
  await writeFile(join(root, "task", ".wanex-task-owner"), "internal");
  const environment = new NativeExecutionEnvironment({ environmentId: "child", strategy: { kind: "direct" } });
  close.push(() => environment.close());
  const scope = await environment.bind({ scopeId: "child", fileSystemRoots: [{ id: "task", path: join(root, "task") }], policy: { revision: 1, filesystem: { roots: [{ id: "task", effects: ["read"] }], maxReadBytes: 4096, maxDirectoryEntries: 1024 }, process: { oneShot: false, managed: false, cleanup: "runtime_process_tree", environmentVariables: [] }, network: "unrestricted", isolation: "none", pty: false } });
  close.push(() => scope.close());
  const result = await captureWorkspaceInventory({ root: join(root, "task"), fileSystem: scope.fileSystem, process: scope.process });
  expect(result.source).toBe("directory"); expect(result.files.map(file => file.path)).toEqual(["report.md"]);
  expect((await capture()).source).toBe("git");
});
it("partial inventories and unreadable bytes never fabricate changes or unbounded previews", async () => {
  const { root, capture } = await setup();
  await writeFile(join(root, "large.txt"), "x".repeat(100));
  await writeFile(join(root, "small.md"), "before");
  const before = await capture({ fileBytes: 20, textBytes: 3 });
  expect(before.partial).toBe(true); expect(before.files.find(file => file.path === "large.txt")?.sha256).toBeUndefined();
  expect(before.files.find(file => file.path === "small.md")?.text).toBeUndefined();
  await writeFile(join(root, "large.txt"), "small");
  const after = await capture();
  expect(compareWorkspaceInventories(before, after)).toEqual([]);
  const limited = await capture({ entries: 1 });
  expect(limited.enumerationComplete).toBe(false);
  expect(compareWorkspaceInventories(limited, after)).toEqual([]);
});
