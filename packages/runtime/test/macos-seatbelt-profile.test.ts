import { execFileSync } from "node:child_process"
import { realpathSync } from "node:fs"
import { describe, expect, it } from "vite-plus/test"
import {
  pathDirectoriesFromEnvironment,
  projectMacosSeatbeltProfile
} from "../src/execution/macos/profile.js"
import type { ExecutionPolicySnapshot } from "@wanex/protocol"

describe("macOS Seatbelt profile projection", () => {
  it("projects canonical roots and keeps each filesystem effect explicit", () => {
    const result = projectMacosSeatbeltProfile({
      policy: policy({
        roots: [
          { id: "zeta", effects: ["remove", "create"] },
          { id: "alpha", effects: ["read", "write"] }
        ]
      }),
      roots: [
        { id: "zeta", path: "/private/var/folders/wanex-zeta" },
        { id: "alpha", path: "/private/var/folders/wanex-alpha" }
      ],
      cwd: "/private/var/folders/wanex-alpha",
      program: "/bin/sh",
      args: ["-c", "printf '%s' \"$0\""],
      pathDirectories: ["/usr/bin", "/usr/bin"]
    })

    expect(result.definitions).toEqual([
      { name: "WORKING_DIRECTORY", path: "/private/var/folders/wanex-alpha" },
      { name: "READ_ROOT_0", path: "/private/var/folders/wanex-alpha" },
      { name: "WRITE_ROOT_0", path: "/private/var/folders/wanex-alpha" },
      { name: "MUTABLE_ROOT_0", path: "/private/var/folders/wanex-alpha" },
      { name: "CREATE_ROOT_1", path: "/private/var/folders/wanex-zeta" },
      { name: "REMOVE_ROOT_1", path: "/private/var/folders/wanex-zeta" },
      { name: "MUTABLE_ROOT_1", path: "/private/var/folders/wanex-zeta" },
      { name: "EXECUTABLE", path: "/bin/sh" },
      { name: "PATH_0", path: "/usr/bin" }
    ])
    expect(result.profile).toContain(
      "(allow file-read* file-test-existence\n  (subpath (param \"READ_ROOT_0\")))",
    )
    expect(result.profile).toContain(
      "(allow file-write-data\n  (subpath (param \"WRITE_ROOT_0\")))",
    )
    expect(result.profile).toContain(
      "(allow file-write-create\n  (subpath (param \"CREATE_ROOT_1\")))",
    )
    expect(result.profile).toContain(
      "(allow file-write-unlink\n  (subpath (param \"REMOVE_ROOT_1\")))",
    )
    expect(result.profile).toContain(
      "(deny file-write-unlink (require-all (literal (param \"MUTABLE_ROOT_1\")) (vnode-type DIRECTORY)))",
    )
    expect(result.profile).not.toContain('(allow network-outbound)\n(allow network-inbound)')
    expect(result.profile).not.toContain('(allow file-write* (subpath "/tmp"))')
    expect(result.profile).not.toContain('^/dev/ttys[0-9]+$')
    // Effects from distinct roots must never combine into mode authority.
    expect(result.profile).not.toContain("(allow file-write-mode")
    expect(result.profile).not.toContain("(allow file-write-xattr")
  })

  it("scopes writable temp directory via SANDBOX_TEMP_DIR when tempDir is provided", () => {
    const result = projectMacosSeatbeltProfile({
      policy: policy({
        roots: [{ id: "workspace", effects: ["read", "write", "create", "remove"] }]
      }),
      roots: [{ id: "workspace", path: "/private/var/folders/wanex" }],
      cwd: "/private/var/folders/wanex",
      program: "/bin/sh",
      args: [],
      pathDirectories: ["/bin"],
      tempDir: "/private/var/folders/wanex-tmp"
    })
    expect(result.definitions).toContainEqual({
      name: "TEMP_DIR",
      path: "/private/var/folders/wanex-tmp"
    })
    expect(result.profile).toContain('(subpath (param "TEMP_DIR"))')
  })

  it("adds unrestricted network only when policy requests it", () => {
    const result = projectMacosSeatbeltProfile({
      policy: policy({ network: "unrestricted" }),
      roots: [{ id: "workspace", path: "/private/var/folders/wanex" }],
      cwd: "/private/var/folders/wanex",
      program: "sh",
      args: [],
      pathDirectories: ["/bin"]
    })

    expect(result.profile).toContain("(allow network-outbound)\n(allow network-inbound)")
    expect(result.command.at(-2)).toBe("--")
    expect(result.command.at(-1)).toBe("sh")
  })

  it("allows both Homebrew installation prefixes used by macOS targets", () => {
    const result = projectMacosSeatbeltProfile({
      policy: policy(),
      roots: [{ id: "workspace", path: "/workspace" }],
      cwd: "/workspace",
      program: "/usr/local/Cellar/git/2.55.0/bin/git",
      args: ["rev-parse", "--show-toplevel"],
      pathDirectories: ["/usr/local/bin"]
    })

    expect(result.profile).toContain('(subpath "/opt/homebrew/Cellar")')
    expect(result.profile).toContain('(subpath "/opt/homebrew/opt")')
    expect(result.profile).toContain('(allow file-read* (subpath "/opt/homebrew/etc/ca-certificates"))')
    expect(result.profile).toContain('(allow file-read* (subpath "/usr/local/etc/ca-certificates"))')
    expect(result.profile).not.toContain('(allow file-write* (subpath "/opt/homebrew/etc/ca-certificates"))')
    expect(result.profile).toContain('(subpath "/opt/homebrew/etc/openssl@3")')
    expect(result.profile).toContain('(subpath "/usr/local/Cellar")')
    expect(result.profile).toContain('(subpath "/usr/local/opt")')
    expect(result.profile).toContain('(subpath "/usr/local/lib")')
    expect(result.profile).toContain('(subpath "/usr/local/etc/openssl@3")')
  })

  it("resolves empty and relative PATH entries against the admitted cwd", () => {
    expect(pathDirectoriesFromEnvironment("/usr/bin::tools", "/workspace")).toEqual([
      "/usr/bin",
      "/workspace",
      "/workspace/tools"
    ])
  })

  it("rejects relative or control-character paths before producing a profile", () => {
    expect(() =>
      projectMacosSeatbeltProfile({
        policy: policy(),
        roots: [{ id: "workspace", path: "workspace" }],
        cwd: "/workspace",
        program: "sh",
        args: [],
        pathDirectories: []
      }),
    ).toThrow("Seatbelt filesystem root workspace must be an absolute path")

    expect(() =>
      projectMacosSeatbeltProfile({
        policy: policy(),
        roots: [{ id: "workspace", path: "/workspace" }],
        cwd: "/workspace\nmalicious",
        program: "sh",
        args: [],
        pathDirectories: []
      }),
    ).toThrow("Seatbelt working directory must be an absolute path")
  })
})

function policy(
  overrides: {
    readonly roots?: ExecutionPolicySnapshot["filesystem"]["roots"]
    readonly network?: ExecutionPolicySnapshot["network"]
  } = {},
): ExecutionPolicySnapshot {
  return {
    revision: 1,
    filesystem: {
      roots: overrides.roots ?? [{ id: "workspace", effects: ["read"] }],
      maxReadBytes: 1_024,
      maxDirectoryEntries: 100
    },
    process: {
      oneShot: true,
      managed: true,
      cleanup: "durable_supervisor",
      environmentVariables: []
    },
    network: overrides.network ?? "denied",
    isolation: "os",
    pty: false
  }
}

it.runIf(process.platform === "darwin")("loads Python default CA trust through the production sandbox without network", () => {
  const program = realpathSync(execFileSync("python3", ["-c", "import sys; print(sys.executable)"], { encoding: "utf8" }).trim())
  const script = "import ssl,json; c=ssl.create_default_context(); print(json.dumps(c.cert_store_stats()))"
  const direct = JSON.parse(execFileSync(program, ["-c", script], { encoding: "utf8" }))
  expect(direct.x509_ca).toBeGreaterThan(0)
  const projection = projectMacosSeatbeltProfile({ policy: policy(), roots: [{ id: "workspace", path: "/private/tmp" }], cwd: "/private/tmp",
    program, args: ["-c", script], pathDirectories: ["/usr/bin", "/opt/homebrew/bin", "/usr/local/bin"] })
  const sandboxed = JSON.parse(execFileSync("/usr/bin/sandbox-exec", [...projection.command], { encoding: "utf8", cwd: "/private/tmp", env: { PATH: "/usr/bin:/opt/homebrew/bin:/usr/local/bin" } }))
  expect(sandboxed.x509_ca).toBe(direct.x509_ca)
})
