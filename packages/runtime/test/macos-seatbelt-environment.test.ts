import { createServer } from "node:net"
import { execFile } from "node:child_process"
import { chmod, mkdir, symlink, mkdtemp, readFile, realpath, rm, stat, writeFile } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { promisify } from "node:util"
import { describe, expect, it } from "vite-plus/test"
import {
  MacosSeatbeltExecutionEnvironment,
  NativeChildSupervisor,
  NativeExecutionEnvironment
} from "../src/execution/index.js"
import type { ExecutionPolicySnapshot } from "@wanex/protocol"

const serviceBin = join(
  import.meta.dirname,
  `../../../target/debug/wanex-system-service${process.platform === "win32" ? ".exe" : ""}`,
)
const execFileAsync = promisify(execFile)

describe.runIf(process.platform === "darwin")("macOS Seatbelt environment", () => {
  it("protects Git control paths in both library access and real sandboxed commands", async () => {
    const root = await mkdtemp(join(tmpdir(), "wanex-seatbelt-protected-"));
    const outside = await mkdtemp(join(tmpdir(), "wanex-seatbelt-original-"));
    const environment = createEnvironment("seatbelt_protected");
    try {
      await writeFile(join(root, ".git"), "gitdir: original-control");
      await mkdir(join(root, "nested"));
      await writeFile(join(root, "nested/protected.txt"), "CONTROL");
      await symlink(join(root, "nested/protected.txt"), join(root, "alias"));
      await writeFile(join(outside, "note.txt"), "ORIGINAL");
      const base = policy();
      const scope = await environment.bind({ scopeId: "scope_protected", policy: {
        ...base, filesystem: { ...base.filesystem, roots: [{ id: "workspace", effects: ["create", "read", "remove", "write"], readOnlyPaths: [".git", "nested/protected.txt"] }] },
      }, fileSystemRoots: [{ id: "workspace", path: root }], supervisorClaim: claim("scope_protected") });
      try {
        expect(new TextDecoder().decode(await scope.fileSystem.read(join(root, ".git")))).toContain("gitdir");
        await expect(scope.fileSystem.copyFile(join(root, ".git"), join(root, "nested/protected.txt"), { overwrite: true })).rejects.toThrow();
        await expect(scope.fileSystem.remove(join(root, ".git"))).rejects.toThrow();
        await expect(scope.fileSystem.remove(join(root, "nested"), { recursive: true })).rejects.toThrow();
        await expect(scope.fileSystem.remove(join(root, "alias"))).rejects.toThrow();
        const result = await scope.process.execute({ program: process.execPath, cwd: root, args: ["-e", [
          "const fs=require('node:fs');const r={}",
          "for(const path of ['.git','nested/protected.txt','alias',process.argv[1]]){try{fs.writeFileSync(path,'BAD');r[path]='allowed'}catch(e){r[path]=e.code}}",
          "try{fs.renameSync('.git','.git-backup');r.rename='allowed'}catch(e){r.rename=e.code}",
          "fs.writeFileSync('ordinary.txt','OK');process.stdout.write(JSON.stringify(r))",
        ].join(";"), join(outside, "note.txt")] });
        expect(result).toMatchObject({ exitCode: 0, cleanup: "completed" });
        for (const [path, code] of Object.entries(JSON.parse(result.stdout.text))) expect(code, path + ": " + result.stdout.text).toMatch(/^(EACCES|EPERM)$/);
        expect(await readFile(join(root, ".git"), "utf8")).toBe("gitdir: original-control");
        expect(await readFile(join(root, "nested/protected.txt"), "utf8")).toBe("CONTROL");
        expect(await readFile(join(outside, "note.txt"), "utf8")).toBe("ORIGINAL");
        expect(await readFile(join(root, "ordinary.txt"), "utf8")).toBe("OK");
      } finally { await scope.close(); }
    } finally { await environment.close(); await rm(root, { recursive: true, force: true }); await rm(outside, { recursive: true, force: true }); }
  });

  it("restores only the access marker on regular transaction staging files inside a writable root", async () => {
    const root = await mkdtemp(join(tmpdir(), "wanex-seatbelt-xattr-")), outside = await mkdtemp(join(tmpdir(), "wanex-seatbelt-xattr-outside-"))
    const staged = join(root, ".wanex-" + "a".repeat(64) + "-0.tmp")
    const ordinary = join(root, "ordinary.txt"), foreign = join(outside, ".wanex-" + "a".repeat(64) + "-0.tmp")
    for (const path of [staged, ordinary, foreign]) await writeFile(path, "before")
    const environment = createEnvironment("seatbelt_access_metadata")
    try {
      for (const [index, effects] of ([["read"], ["read", "write"], ["read", "create"], ["read", "write", "create"]] as const).entries()) {
        const scopeId = `scope_access_metadata_${index}`, base = policy()
        const scope = await environment.bind({ scopeId, policy: { ...base, filesystem: { ...base.filesystem, roots: [{ id: "workspace", effects }] } }, fileSystemRoots: [{ id: "workspace", path: root }], supervisorClaim: claim(scopeId) })
        try {
          const run = (path: string, attribute = "com.apple.macl") => scope.process.execute({ program: "/usr/bin/xattr", args: ["-wx", attribute, "0100" + "55".repeat(16) + "00".repeat(54), path], cwd: root })
          const permitted = await run(staged)
          expect(permitted.exitCode === 0, permitted.stderr.text).toBe(index === 3)
          for (const [path, attribute] of [[ordinary, "com.apple.macl"], [foreign, "com.apple.macl"], [root, "com.apple.macl"], [staged, "com.apple.quarantine"], [staged, "user.custom"]]) {
            expect((await run(path!, attribute!)).exitCode).not.toBe(0)
          }
        } finally { await scope.close() }
      }
    } finally { await environment.close(); await rm(root, { recursive: true, force: true }); await rm(outside, { recursive: true, force: true }) }
  })

  it("sets regular-file modes only with write and create on the same admitted root", async () => {
    const root = await mkdtemp(join(tmpdir(), "wanex-seatbelt-mode-"))
    const outside = await mkdtemp(join(tmpdir(), "wanex-seatbelt-mode-outside-"))
    const insideFile = join(root, "inside.txt"), outsideFile = join(outside, "outside.txt")
    await writeFile(insideFile, "inside", { mode: 0o600 })
    await writeFile(outsideFile, "outside", { mode: 0o600 })
    const environment = createEnvironment("seatbelt_modes")
    try {
      const effects = [["read"], ["read", "write"], ["read", "create"], ["read", "write", "create"]] as const
      for (const [index, allowed] of effects.entries()) {
        await chmod(insideFile, 0o600)
        const scopeId = `scope_modes_${index}`
        const base = policy()
        const scope = await environment.bind({ scopeId,
          policy: { ...base, filesystem: { ...base.filesystem, roots: [{ id: "workspace", effects: allowed }] } },
          fileSystemRoots: [{ id: "workspace", path: root }], supervisorClaim: claim(scopeId) })
        try {
          const result = await scope.process.execute({ program: process.execPath, cwd: root,
            args: ["-e", `const fs=require('node:fs');const r={};for(const [name,path] of [['inside',process.argv[1]],['outside',process.argv[2]],['directory',process.argv[3]]]){try{const fd=fs.openSync(path,'r');try{fs.fchmodSync(fd,0o755);r[name]='allowed'}finally{fs.closeSync(fd)}}catch(e){r[name]=e.code}}process.stdout.write(JSON.stringify(r))`, insideFile, outsideFile, root] })
          expect(result).toMatchObject({ exitCode: 0, termination: "exited", cleanup: "completed" })
          expect(JSON.parse(result.stdout.text)).toEqual({
            inside: index === 3 ? "allowed" : expect.stringMatching(/^(EACCES|EPERM)$/),
            outside: expect.stringMatching(/^(EACCES|EPERM)$/),
            directory: expect.stringMatching(/^(EACCES|EPERM)$/)
          })
          expect((await stat(insideFile)).mode & 0o777).toBe(index === 3 ? 0o755 : 0o600)
          expect((await stat(outsideFile)).mode & 0o777).toBe(0o600)
          expect(await readFile(insideFile, "utf8")).toBe("inside")
        } finally { await scope.close() }
      }
    } finally {
      await environment.close()
      await rm(root, { recursive: true, force: true })
      await rm(outside, { recursive: true, force: true })
    }
  })

  it("enforces the admitted root in nested Node processes", async () => {
    const root = await mkdtemp(join(tmpdir(), "wanex-seatbelt-root-"))
    const outside = await mkdtemp(join(tmpdir(), "wanex-seatbelt-outside-"))
    const outsideSecret = join(outside, "secret.txt")
    const outsideWrite = join(outside, "should-not-exist.txt")
    const insideWrite = join(root, "inside.txt")
    await writeFile(outsideSecret, "outside", "utf8")
    const environment = createEnvironment("seatbelt_root")
    try {
      const scope = await environment.bind({
        scopeId: "scope_seatbelt_root",
        policy: policy({ isolation: "os" }),
        fileSystemRoots: [{ id: "workspace", path: root }],
        supervisorClaim: claim("scope_seatbelt_root")
      })
      const result = await scope.process.execute({
        program: process.execPath,
        args: [
          "-e",
          [
            "const fs=require('node:fs')",
            "const outcome={}",
            "try{outcome.read=fs.readFileSync(process.argv[1],'utf8')}catch(error){outcome.readError=error.code}",
            "try{fs.writeFileSync(process.argv[2],'blocked')}catch(error){outcome.writeError=error.code}",
            "fs.writeFileSync(process.argv[3],'inside')",
            "process.stdout.write(JSON.stringify(outcome))"
          ].join(";"),
          outsideSecret,
          outsideWrite,
          insideWrite
        ],
        cwd: root
      })
      expect(result).toMatchObject({
        termination: "exited",
        exitCode: 0,
        cleanup: "completed"
      })
      expect(JSON.parse(result.stdout.text)).toMatchObject({
        readError: expect.stringMatching(/^(EACCES|EPERM)$/),
        writeError: expect.stringMatching(/^(EACCES|EPERM)$/)
      })
      await expect(readFile(insideWrite, "utf8")).resolves.toBe("inside")
      await expect(readFile(outsideWrite, "utf8")).rejects.toMatchObject({
        code: "ENOENT"
      })
      await scope.close()
    } finally {
      await environment.close()
      await rm(root, { recursive: true, force: true })
      await rm(outside, { recursive: true, force: true })
    }
  })

  it("resolves PATH programs before entering the Seatbelt boundary", async () => {
    const root = await mkdtemp(join(tmpdir(), "wanex-seatbelt-git-"))
    try {
      await execFileAsync("git", ["-C", root, "init"], { encoding: "utf8" })
      const canonicalRoot = await realpath(root)
      const environment = createEnvironment("seatbelt_git")
      try {
        const scope = await environment.bind({
          scopeId: "scope_seatbelt_git",
          policy: policy({ isolation: "os" }),
          fileSystemRoots: [{ id: "workspace", path: root }],
          supervisorClaim: claim("scope_seatbelt_git")
        })
        try {
          await expect(scope.process.execute({
            program: "git",
            args: ["rev-parse", "--show-toplevel"],
            cwd: root
          })).resolves.toMatchObject({
            termination: "exited",
            exitCode: 0,
            cleanup: "completed",
            stdout: { text: `${canonicalRoot}\n` }
          })
        } finally {
          await scope.close()
        }
      } finally {
        await environment.close()
      }
    } finally {
      await rm(root, { recursive: true, force: true })
    }
  })

  it("enforces network policy at the OS boundary", async () => {
    const root = await mkdtemp(join(tmpdir(), "wanex-seatbelt-network-"))
    const server = createServer((socket) => {
      socket.on("error", () => {})
      socket.end("connected")
    })
    await new Promise<void>((resolve, reject) => {
      server.once("error", reject)
      server.listen(0, "127.0.0.1", () => resolve())
    })
    const address = server.address()
    if (address === null || typeof address === "string") {
      throw new Error("test server did not expose a TCP port")
    }
    const environment = createEnvironment("seatbelt_network")
    try {
      const run = async (network: ExecutionPolicySnapshot["network"], scopeId: string) => {
        const scope = await environment.bind({
          scopeId,
          policy: policy({ network, isolation: "os" }),
          fileSystemRoots: [{ id: "workspace", path: root }],
          supervisorClaim: claim(scopeId)
        })
        try {
          const result = await scope.process.execute({
            program: process.execPath,
            args: [
              "-e",
              "const net=require('node:net');const s=net.createConnection({host:'127.0.0.1',port:Number(process.argv[1])});s.once('connect',()=>{process.stdout.write('connected');s.destroy()});s.once('error',()=>process.stdout.write('denied'))",
              String(address.port)
            ],
            cwd: root
          })
          return result
        } finally {
          await scope.close()
        }
      }

      await expect(run("denied", "scope_seatbelt_network_denied")).resolves.toMatchObject({
        stdout: { text: "denied" },
        cleanup: "completed"
      })
      await expect(run("unrestricted", "scope_seatbelt_network_open")).resolves.toMatchObject({
        stdout: { text: "connected" },
        cleanup: "completed"
      })
    } finally {
      await environment.close()
      await new Promise<void>((resolve) => server.close(() => resolve()))
      await rm(root, { recursive: true, force: true })
    }
  })

  it("keeps PTY interaction inside the Seatbelt execution boundary", async () => {
    const root = await mkdtemp(join(tmpdir(), "wanex-seatbelt-pty-"))
    const environment = createEnvironment("seatbelt_pty")
    try {
      const scope = await environment.bind({
        scopeId: "scope_seatbelt_pty",
        policy: policy({ pty: true }),
        fileSystemRoots: [{ id: "workspace", path: root }],
        supervisorClaim: claim("scope_seatbelt_pty")
      })
      expect(environment.capabilities.pty.supported).toBe(true)
      const terminal = await scope.terminal?.start({
        program: "/bin/sh",
        args: ["-c", "printf 'tty:%s\\n' \"$(test -t 0 && echo true || echo false)\"; while IFS= read -r line; do printf 'echo:%s\\n' \"$line\"; [ \"$line\" = finish ] && exit 0; done"],
        cwd: root,
        size: { columns: 80, rows: 24 },
        outputBytes: 4_096
      })
      expect(terminal).toBeDefined()
      await terminal!.write("finish\n")
      await expect(terminal!.wait()).resolves.toMatchObject({
        termination: "exited",
        exitCode: 0,
        cleanup: "completed",
        output: { text: expect.stringContaining("tty:true") }
      })
      await scope.close()
    } finally {
      await environment.close()
      await rm(root, { recursive: true, force: true })
    }
  })
})

function createEnvironment(environmentId: string): MacosSeatbeltExecutionEnvironment {
  return new MacosSeatbeltExecutionEnvironment({
    environmentId,
    childSupervisor: new NativeChildSupervisor({ serviceBin }),
    nativeEnvironmentFactory: (options) => new NativeExecutionEnvironment(options),
    terminationGraceMs: 30,
    cleanupTimeoutMs: 1_000
  })
}

function claim(scopeId: string) {
  return {
    runId: `run_${scopeId}`,
    attemptId: `attempt_${scopeId}`,
    claimToken: "c".repeat(64)
  }
}

function policy(
  overrides: {
    readonly network?: ExecutionPolicySnapshot["network"]
    readonly isolation?: ExecutionPolicySnapshot["isolation"]
    readonly pty?: boolean
  } = {},
): ExecutionPolicySnapshot {
  return {
    revision: 1,
    filesystem: {
      roots: [{ id: "workspace", effects: ["create", "read", "remove", "write"] }],
      maxReadBytes: 1024 * 1024,
      maxDirectoryEntries: 1_000
    },
    process: {
      oneShot: true,
      managed: overrides.pty ?? false,
      cleanup: "durable_supervisor",
      environmentVariables: []
    },
    network: overrides.network ?? "denied",
    isolation: overrides.isolation ?? "os",
    pty: overrides.pty ?? false
  }
}
