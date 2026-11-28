import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { afterEach, describe, expect, it } from "vite-plus/test";
import type { ExecutionPolicySnapshot } from "@wanex/protocol";
import {
  LinuxSandboxExecutionEnvironment,
  NativeChildSupervisor,
  NativeExecutionEnvironment,
  WindowsSandboxExecutionEnvironment,
  createPlatformSandboxExecutionEnvironment,
  projectHelperSandboxSpec,
  type ExecutionEnvironment,
} from "../src/execution/index.js";

const serviceBin = resolve(
  import.meta.dirname,
  `../../../target/debug/wanex-system-service${process.platform === "win32" ? ".exe" : ""}`,
);

const tempDirs: string[] = [];
const environments: ExecutionEnvironment[] = [];

afterEach(async () => {
  while (environments.length > 0) {
    await environments.pop()!.close();
  }
  while (tempDirs.length > 0) {
    await rm(tempDirs.pop()!, { recursive: true, force: true });
  }
});

async function makeTempDir(prefix: string): Promise<string> {
  const dir = await mkdtemp(join(tmpdir(), prefix));
  tempDirs.push(dir);
  return dir;
}

function makePolicy(options: {
  readonly effects: readonly ("read" | "write" | "create" | "remove")[];
  readonly network: "denied" | "unrestricted";
  readonly pty?: boolean;
  readonly readOnlyPaths?: readonly string[];
}): ExecutionPolicySnapshot {
  return {
    revision: 1,
    filesystem: {
      roots: [
        {
          id: "workspace",
          effects: options.effects,
          ...(options.readOnlyPaths === undefined
            ? {}
            : { readOnlyPaths: options.readOnlyPaths }),
        },
      ],
      maxReadBytes: 1_048_576,
      maxDirectoryEntries: 1_024,
    },
    process: {
      oneShot: true,
      managed: true,
      cleanup: "durable_supervisor",
      environmentVariables: [],
    },
    network: options.network,
    isolation: "os",
    pty: options.pty ?? false,
  };
}

describe("Phase 2117: three-platform native OS sandbox parity", () => {
  it("projects read-only, workspace-write, and control-plane policies into helper sandbox specs", () => {
    const roots = [{ id: "workspace", path: "/tmp/project" }];

    expect(
      projectHelperSandboxSpec({
        policy: {
          ...makePolicy({ effects: ["read"], network: "unrestricted" }),
          isolation: "none",
        },
        roots,
      }),
    ).toBeUndefined();

    expect(
      projectHelperSandboxSpec({
        policy: makePolicy({ effects: ["read"], network: "denied" }),
        roots,
        tempDir: "/tmp/ignored-in-ro",
      }),
    ).toEqual({
      mode: "read_only",
      writableRoots: [],
      network: "denied",
    });

    expect(
      projectHelperSandboxSpec({
        policy: makePolicy({
          effects: ["read", "write", "create", "remove"],
          network: "unrestricted",
          readOnlyPaths: [".git"],
        }),
        roots,
        tempDir: "/tmp/sandbox-priv",
      }),
    ).toEqual({
      mode: "workspace_write",
      writableRoots: ["/tmp/project"],
      readOnlySubpaths: [join("/tmp/project", ".git")],
      network: "unrestricted",
      tempDir: "/tmp/sandbox-priv",
    });
  });

  it("reports honest capabilities per platform and fails closed on mismatched hosts", async () => {
    const supervisor = new NativeChildSupervisor({ serviceBin });
    const nativeFactory = (options: ConstructorParameters<typeof NativeExecutionEnvironment>[0]) =>
      new NativeExecutionEnvironment(options);

    const linux = new LinuxSandboxExecutionEnvironment({
      environmentId: "linux_caps",
      platform: "linux",
      childSupervisor: supervisor,
      nativeEnvironmentFactory: nativeFactory,
    });
    expect(linux.descriptor.kind).toBe("linux-sandbox");
    expect(linux.capabilities).toMatchObject({
      isolation: { enforcement: "os" },
      filesystem: { enforcement: "os" },
      network: { enforcement: "os" },
      pty: { supported: true },
    });
    await linux.close();

    const win = new WindowsSandboxExecutionEnvironment({
      environmentId: "windows_caps",
      platform: "win32",
      childSupervisor: supervisor,
      nativeEnvironmentFactory: nativeFactory,
    });
    expect(win.descriptor.kind).toBe("windows-sandbox");
    expect(win.capabilities).toMatchObject({
      isolation: { enforcement: "os" },
      filesystem: { enforcement: "os" },
      network: { enforcement: "none" },
      pty: { supported: true },
    });
    await win.close();

    expect(
      () =>
        new LinuxSandboxExecutionEnvironment({
          environmentId: "bad_host",
          platform: "darwin",
          childSupervisor: supervisor,
          nativeEnvironmentFactory: nativeFactory,
        }),
    ).toThrow("linux.sandbox");

    expect(
      () =>
        new WindowsSandboxExecutionEnvironment({
          environmentId: "bad_host_win",
          platform: "linux",
          childSupervisor: supervisor,
          nativeEnvironmentFactory: nativeFactory,
        }),
    ).toThrow("win32.sandbox");
  });

  it("enforces workspace-write and read-only OS isolation on the current platform", async () => {
    const workspace = await makeTempDir("wanex-platform-sandbox-ws-");
    const outside = await makeTempDir("wanex-platform-sandbox-out-");
    await writeFile(join(workspace, "seed.txt"), "seed\n", "utf8");
    await mkdir(join(workspace, ".git"), { recursive: true });
    await writeFile(join(workspace, ".git", "HEAD"), "ref: refs/heads/main\n", "utf8");

    const env = createPlatformSandboxExecutionEnvironment({
      environmentId: "platform_sandbox_live",
      childSupervisor: new NativeChildSupervisor({ serviceBin }),
      nativeEnvironmentFactory: (options) => new NativeExecutionEnvironment(options),
      terminationGraceMs: 50,
      cleanupTimeoutMs: 2_000,
    });
    environments.push(env);

    expect(env.capabilities.isolation.enforcement).toBe("os");
    expect(env.capabilities.filesystem.enforcement).toBe("os");
    expect(env.capabilities.pty.supported).toBe(true);

    // 1. workspace-write allows writing inside workspace and blocks writes outside workspace
    //    as well as writes into protected read-only subpaths (such as .git).
    const rwScope = await env.bind({
      scopeId: "scope_platform_rw",
      policy: makePolicy({
        effects: ["read", "write", "create", "remove"],
        network: "unrestricted",
        readOnlyPaths: [".git"],
      }),
      fileSystemRoots: [{ id: "workspace", path: workspace }],
    });
    try {
      const insideWrite = await rwScope.process.execute({
        program: process.execPath,
        args: [
          "-e",
          "const fs=require('node:fs');fs.writeFileSync(process.argv[1],'ok\\n');",
          join(workspace, "created.txt"),
        ],
        cwd: workspace,
      });
      expect(insideWrite.exitCode, insideWrite.stderr.text).toBe(0);
      expect(await readFile(join(workspace, "created.txt"), "utf8")).toBe("ok\n");

      const gitWrite = await rwScope.process.execute({
        program: process.execPath,
        args: [
          "-e",
          "const fs=require('node:fs');fs.writeFileSync(process.argv[1],'pwned\\n');",
          join(workspace, ".git", "HEAD"),
        ],
        cwd: workspace,
      });
      expect(gitWrite.exitCode).not.toBe(0);
      expect(await readFile(join(workspace, ".git", "HEAD"), "utf8")).toBe(
        "ref: refs/heads/main\n",
      );

      // Large stdin (> 128 KiB) must pump asynchronously without deadlocking stdout/stderr.
      const largePayload = "x".repeat(160 * 1024);
      const echoStdin = await rwScope.process.execute({
        program: process.execPath,
        args: [
          "-e",
          "let n=0; process.stdout.write('y'.repeat(96*1024)); process.stdin.on('data',c=>n+=c.length); process.stdin.on('end',()=>process.stdout.write(':'+n));",
        ],
        cwd: workspace,
        stdin: largePayload,
      });
      expect(echoStdin.exitCode, echoStdin.stderr.text).toBe(0);
      expect(echoStdin.stdout.text.endsWith(`:${largePayload.length}`)).toBe(true);

      const outsideEscape = await rwScope.process.execute({
        program: process.execPath,
        args: [
          "-e",
          "const fs=require('node:fs');fs.writeFileSync(process.argv[1],'escaped\\n');",
          join(outside, "escaped.txt"),
        ],
        cwd: workspace,
      });
      expect(outsideEscape.exitCode).not.toBe(0);
    } finally {
      await rwScope.close();
    }

    // 2. read-only allows reading workspace and blocks writing even inside workspace.
    const roNetwork = env.capabilities.network.enforcement === "os" ? "denied" : "unrestricted";
    const roScope = await env.bind({
      scopeId: "scope_platform_ro",
      policy: makePolicy({
        effects: ["read"],
        network: roNetwork,
      }),
      fileSystemRoots: [{ id: "workspace", path: workspace }],
    });
    try {
      const readRes = await roScope.process.execute({
        program: process.execPath,
        args: [
          "-e",
          "const fs=require('node:fs');process.stdout.write(fs.readFileSync(process.argv[1],'utf8'));",
          join(workspace, "seed.txt"),
        ],
        cwd: workspace,
      });
      expect(readRes.exitCode, readRes.stderr.text).toBe(0);
      expect(readRes.stdout.text).toBe("seed\n");

      const roWrite = await roScope.process.execute({
        program: process.execPath,
        args: [
          "-e",
          "const fs=require('node:fs');fs.writeFileSync(process.argv[1],'denied\\n');",
          join(workspace, "should-fail.txt"),
        ],
        cwd: workspace,
      });
      expect(roWrite.exitCode).not.toBe(0);

      // 3. On platforms with OS network enforcement (macOS Seatbelt / Linux Seccomp), network: denied blocks IP sockets.
      if (env.capabilities.network.enforcement === "os") {
        const netCheck = await roScope.process.execute({
          program: process.execPath,
          args: [
            "-e",
            "const net=require('node:net');const s=net.createServer();s.on('error',()=>process.exit(42));s.listen(0,'127.0.0.1',()=>{s.close();process.exit(0);});",
          ],
          cwd: workspace,
        });
        expect(netCheck.exitCode).toBe(42);
      }
    } finally {
      await roScope.close();
    }
  });
});
