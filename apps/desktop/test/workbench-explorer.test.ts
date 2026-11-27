import { execFile } from "node:child_process";
import { mkdtemp, mkdir, realpath, rm, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { promisify } from "node:util";
import { afterEach, describe, expect, it } from "vite-plus/test";
import {
  commitWorkspaceGitChanges,
  discardWorkspaceGitPaths,
  inferPreviewLanguage,
  listWorkspaceDirectory,
  normalizeRelativePath,
  parseGitPorcelainStatus,
  readWorkspaceFilePreview,
  readWorkspaceGitDiff,
  readWorkspaceGitStatus,
  resolveContainedPath,
  searchWorkspaceContent,
  searchWorkspaceFiles,
  stageWorkspaceGitPaths,
  unstageWorkspaceGitPaths,
} from "../src/workbench/explorer.js";

const execFileAsync = promisify(execFile);
const tempDirs: string[] = [];

async function makeTempDir(): Promise<string> {
  const dir = await mkdtemp(join(tmpdir(), "wanex-explorer-"));
  tempDirs.push(dir);
  return await realpath(dir);
}

afterEach(async () => {
  await Promise.all(tempDirs.splice(0).map((dir) => rm(dir, { recursive: true, force: true })));
});

describe("workbench workspace explorer & git reader", () => {
  it("normalizes safe relative paths and rejects traversal or absolute paths", () => {
    expect(normalizeRelativePath("")).toBe("");
    expect(normalizeRelativePath("src/app.ts")).toBe("src/app.ts");
    expect(normalizeRelativePath("src\\nested\\file.rs")).toBe("src/nested/file.rs");
    expect(() => normalizeRelativePath("/etc/passwd")).toThrow();
    expect(() => normalizeRelativePath("../secret.txt")).toThrow();
    expect(() => normalizeRelativePath("a/../../b")).toThrow();
    expect(() => normalizeRelativePath("C:\\Windows\\win.ini")).toThrow();
    expect(() => normalizeRelativePath("a\0b")).toThrow();
  });

  it("lists directories sorted folders-first, skips .git, and blocks symlink escapes", async () => {
    const root = await makeTempDir();
    const outside = await makeTempDir();
    await writeFile(join(outside, "secret.txt"), "top secret", "utf8");
    await mkdir(join(root, ".git"));
    await mkdir(join(root, "src"));
    await writeFile(join(root, "src", "index.ts"), "export const x = 1;\n", "utf8");
    await writeFile(join(root, "README.md"), "# Demo\n", "utf8");
    await symlink(join(outside, "secret.txt"), join(root, "escape.txt"));

    const listing = await listWorkspaceDirectory(root, "");
    expect(listing.entries.map((entry) => `${entry.kind}:${entry.name}`)).toEqual([
      "directory:src",
      "file:README.md",
    ]);
    await expect(resolveContainedPath(root, "escape.txt")).rejects.toThrow("escapes");
    await expect(readWorkspaceFilePreview(root, "escape.txt")).rejects.toThrow("escapes");
  });

  it("reads bounded UTF-8 file previews, infers languages, and flags binary files", async () => {
    const root = await makeTempDir();
    await writeFile(join(root, "main.rs"), 'fn main() { println!("你好"); }\n', "utf8");
    await writeFile(join(root, "image.bin"), Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x00, 0x01]));
    await writeFile(join(root, "huge.txt"), "a".repeat(300 * 1024), "utf8");

    const rustPreview = await readWorkspaceFilePreview(root, "main.rs");
    expect(rustPreview).toMatchObject({
      relativePath: "main.rs",
      language: "rust",
      binary: false,
      truncated: false,
    });
    expect(rustPreview.content).toContain("你好");

    const binaryPreview = await readWorkspaceFilePreview(root, "image.bin");
    expect(binaryPreview.binary).toBe(true);
    expect(binaryPreview.content).toBe("");

    const hugePreview = await readWorkspaceFilePreview(root, "huge.txt");
    expect(hugePreview.truncated).toBe(true);
    expect(hugePreview.content.length).toBe(256 * 1024);

    expect(inferPreviewLanguage("Dockerfile")).toBe("dockerfile");
    expect(inferPreviewLanguage("component.tsx")).toBe("tsx");
  });

  it("returns non-repo status gracefully and parses real git status + staged/unstaged/untracked diffs", async () => {
    const plain = await makeTempDir();
    const nonRepo = await readWorkspaceGitStatus(plain, process.env);
    expect(nonRepo).toEqual({ isGitRepo: false, ahead: 0, behind: 0, entries: [], truncated: false });

    const parsed = parseGitPorcelainStatus("## main...origin/main [ahead 2, behind 1]\nM  staged.ts\n M unstaged.ts\n?? fresh.md\n");
    expect(parsed.branch).toBe("main");
    expect(parsed.ahead).toBe(2);
    expect(parsed.behind).toBe(1);
    expect(parsed.entries.map((entry) => [entry.path, entry.staged, entry.modified, entry.untracked])).toEqual([
      ["staged.ts", true, false, false],
      ["unstaged.ts", false, true, false],
      ["fresh.md", false, false, true],
    ]);

    const repo = await makeTempDir();
    const git = (args: string[]) =>
      execFileAsync("git", args, {
        cwd: repo,
        env: {
          ...process.env,
          GIT_AUTHOR_NAME: "Test",
          GIT_AUTHOR_EMAIL: "test@example.com",
          GIT_COMMITTER_NAME: "Test",
          GIT_COMMITTER_EMAIL: "test@example.com",
        },
      });
    await git(["init", "-b", "main"]);
    await writeFile(join(repo, "app.ts"), "export const v = 1;\n", "utf8");
    await git(["add", "app.ts"]);
    await git(["commit", "-m", "initial"]);

    await writeFile(join(repo, "app.ts"), "export const v = 2;\n", "utf8");
    await writeFile(join(repo, "notes.txt"), "hello untracked\n", "utf8");

    const status = await readWorkspaceGitStatus(repo, process.env);
    expect(status.isGitRepo).toBe(true);
    expect(status.branch).toBe("main");
    expect(status.entries.map((entry) => entry.path)).toEqual(["app.ts", "notes.txt"]);

    const unstagedDiff = await readWorkspaceGitDiff(repo, "app.ts", false, false, process.env);
    expect(unstagedDiff.empty).toBe(false);
    expect(unstagedDiff.diff).toContain("-export const v = 1;");
    expect(unstagedDiff.diff).toContain("+export const v = 2;");
    expect(unstagedDiff.beforeText).toBe("export const v = 1;\n");
    expect(unstagedDiff.afterText).toBe("export const v = 2;\n");

    const untrackedDiff = await readWorkspaceGitDiff(repo, "notes.txt", false, true, process.env);
    expect(untrackedDiff.empty).toBe(false);
    expect(untrackedDiff.diff).toContain("+hello untracked");
    expect(untrackedDiff.beforeText).toBe("");
    expect(untrackedDiff.afterText).toBe("hello untracked\n");

    await git(["add", "app.ts"]);
    const stagedDiff = await readWorkspaceGitDiff(repo, "app.ts", true, false, process.env);
    expect(stagedDiff.empty).toBe(false);
    expect(stagedDiff.beforeText).toBe("export const v = 1;\n");
    expect(stagedDiff.afterText).toBe("export const v = 2;\n");
  });

  it("searches workspace files with ranking and skips heavy/hidden build directories", async () => {
    const root = await makeTempDir();
    await mkdir(join(root, "src", "settings"), { recursive: true });
    await mkdir(join(root, "node_modules", "pkg"), { recursive: true });
    await mkdir(join(root, "target", "debug"), { recursive: true });
    await writeFile(join(root, "src", "settings", "usage.tsx"), "export {};\n", "utf8");
    await writeFile(join(root, "src", "usage-helper.ts"), "export {};\n", "utf8");
    await writeFile(join(root, "node_modules", "pkg", "usage.js"), "module.exports = {};\n", "utf8");
    await writeFile(join(root, "target", "debug", "usage.d"), "", "utf8");

    const result = await searchWorkspaceFiles(root, "usage");
    expect(result.matches.map((entry) => entry.relativePath)).toEqual([
      "src/usage-helper.ts",
      "src/settings/usage.tsx",
    ]);
    expect(result.truncated).toBe(false);

    const exact = await searchWorkspaceFiles(root, "usage.tsx");
    expect(exact.matches.map((entry) => entry.relativePath)).toEqual(["src/settings/usage.tsx"]);
  });

  it("stages, unstages (including unborn HEAD), and makes guarded local commits", async () => {
    const repo = await makeTempDir();
    const gitEnv: NodeJS.ProcessEnv = {
      ...process.env,
      GIT_AUTHOR_NAME: "Test",
      GIT_AUTHOR_EMAIL: "test@example.com",
      GIT_COMMITTER_NAME: "Test",
      GIT_COMMITTER_EMAIL: "test@example.com",
    };
    await execFileAsync("git", ["init", "-b", "main"], { cwd: repo, env: gitEnv });
    await execFileAsync("git", ["config", "core.autocrlf", "false"], { cwd: repo, env: gitEnv });
    await writeFile(join(repo, "a.ts"), "export const a = 1;\n", "utf8");
    await writeFile(join(repo, "b.ts"), "export const b = 2;\n", "utf8");

    await expect(stageWorkspaceGitPaths(repo, ["../outside.ts"], gitEnv)).rejects.toThrow();
    await expect(stageWorkspaceGitPaths(repo, [".git/config"], gitEnv)).rejects.toThrow();
    await expect(commitWorkspaceGitChanges(repo, "   ", gitEnv)).rejects.toThrow("empty");
    await expect(commitWorkspaceGitChanges(repo, "feat: nothing staged", gitEnv)).rejects.toThrow("No staged");

    // Stage and unstage on unborn HEAD
    const stagedInitial = await stageWorkspaceGitPaths(repo, ["a.ts"], gitEnv);
    expect(stagedInitial.entries.find((e) => e.path === "a.ts")?.staged).toBe(true);
    const unstagedInitial = await unstageWorkspaceGitPaths(repo, ["a.ts"], gitEnv);
    expect(unstagedInitial.entries.find((e) => e.path === "a.ts")?.untracked).toBe(true);

    // Stage all and make first commit
    await stageWorkspaceGitPaths(repo, undefined, gitEnv);
    const firstCommit = await commitWorkspaceGitChanges(repo, "feat: initial files", gitEnv);
    expect(firstCommit.hash.length).toBeGreaterThanOrEqual(4);
    expect(firstCommit.summary).toBe("feat: initial files");
    expect((await readWorkspaceGitStatus(repo, gitEnv)).entries).toEqual([]);

    // Post-HEAD stage, unstage, and commit
    await writeFile(join(repo, "a.ts"), "export const a = 10;\n", "utf8");
    const afterStage = await stageWorkspaceGitPaths(repo, ["a.ts"], gitEnv);
    expect(afterStage.entries).toHaveLength(1);
    expect(afterStage.entries[0]?.staged).toBe(true);

    const afterUnstage = await unstageWorkspaceGitPaths(repo, ["a.ts"], gitEnv);
    expect(afterUnstage.entries[0]?.staged).toBe(false);
    expect(afterUnstage.entries[0]?.modified).toBe(true);

    await stageWorkspaceGitPaths(repo, ["a.ts"], gitEnv);
    const secondCommit = await commitWorkspaceGitChanges(repo, "fix: update a", gitEnv);
    expect(secondCommit.summary).toBe("fix: update a");
    expect(secondCommit.hash).not.toBe(firstCommit.hash);
    expect((await readWorkspaceGitStatus(repo, gitEnv)).entries).toEqual([]);

    // Discard tracked working-tree edits, while strictly refusing untracked files
    await writeFile(join(repo, "a.ts"), "export const a = 999;\n", "utf8");
    await writeFile(join(repo, "untracked.ts"), "export const keep = true;\n", "utf8");
    await expect(discardWorkspaceGitPaths(repo, ["untracked.ts"], gitEnv)).rejects.toThrow(
      /untracked/i,
    );
    const afterDiscard = await discardWorkspaceGitPaths(repo, ["a.ts"], gitEnv);
    expect(afterDiscard.entries.map((entry) => entry.path)).toEqual(["untracked.ts"]);
    const restored = await readWorkspaceFilePreview(repo, "a.ts");
    expect(restored.content).toBe("export const a = 10;\n");
  });

  it("greps workspace text content with line/column accuracy while skipping ignored dirs, binaries, and escaping symlinks", async () => {
    const root = await makeTempDir();
    const outside = await makeTempDir();
    await mkdir(join(root, "src"), { recursive: true });
    await mkdir(join(root, "node_modules", "pkg"), { recursive: true });
    await writeFile(
      join(root, "src", "engine.ts"),
      "const header = 'ok';\nexport function runKernelTask() {\n  return 'kernel ready';\n}\n",
      "utf8",
    );
    await writeFile(join(root, "node_modules", "pkg", "index.js"), "kernel ignored\n", "utf8");
    await writeFile(join(root, "src", "binary.bin"), Buffer.from([0x00, 0x6b, 0x65, 0x72, 0x6e, 0x65, 0x6c]));
    await writeFile(join(outside, "secret.txt"), "kernel outside\n", "utf8");
    await symlink(join(outside, "secret.txt"), join(root, "src", "escape.txt"));

    const result = await searchWorkspaceContent(root, "KERNEL", 10);
    expect(result.query).toBe("KERNEL");
    expect(result.truncated).toBe(false);
    expect(result.matches).toEqual([
      {
        path: "src/engine.ts",
        line: 2,
        column: 20,
        preview: "export function runKernelTask() {",
      },
      {
        path: "src/engine.ts",
        line: 3,
        column: 11,
        preview: "return 'kernel ready';",
      },
    ]);

    const limited = await searchWorkspaceContent(root, "kernel", 1);
    expect(limited.matches).toHaveLength(1);
    expect(limited.truncated).toBe(true);
  });
});
