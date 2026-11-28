# Cross-Platform Parity Architecture Plan (Phases 2115–2117)

## Goal

Eliminate functional and experiential parity gaps across macOS, Windows, and Linux in Wanex without weakening security boundaries, adding unnecessary packages, or introducing compatibility debt.

Architectural rule: **upper runtime orchestration, tool semantics, and desktop UX must be platform-independent; OS-specific primitives live strictly inside thin platform backends behind one uniform contract.**

## Course-Correction Guardrail

1. **Shortest user/runtime journey advanced**:
   - A Desktop and SDK user on Windows or Linux can run Agent commands (`workspace_exec`), parallel isolated tasks (`isolated_workspace`), interactive runtime PTYs (`pty.supported = true`), interactive region screenshot capture (`Quick Ask`), theme-aware tray/badge/window chrome, and unified target packaging — matching macOS functionality.
2. **Existing owners & package count**:
   - **Zero new packages added.** All changes land inside existing owners:
     - `apps/desktop` (Desktop shell, tray, taskbar badge, region capture overlay, window chrome, target registry)
     - `apps/assistant-host` & `packages/assistant-ui` (`WebWindowChrome`, workspace execution environment selection & permissions)
     - `packages/runtime` (native PTY capability, cross-platform executable resolution, platform OS sandbox environments)
     - `packages/workspace` (`WorkspaceExecTool` executable resolution)
     - `crates/system-service` (Windows ConPTY, Linux Landlock+Seccomp child sandbox, Windows Restricted Token+ACL child sandbox, linked worktree lock compatibility)
3. **Resource ownership**:
   - Desktop tray `nativeTheme` listener, region capture overlay `BrowserWindow`, and Windows overlay icons are owned by Desktop main lifecycle and released deterministically on `dispose()` / window close.
   - ConPTY handles (`HPCON`), pipes, Job Objects, restricted tokens, and per-invocation private temp directories are owned by `wanex-system-service --workspace-child` and released via RAII `Drop` guards before exit.
   - Injected Electron / supervisor factories remain borrowed.
4. **Executable acceptance**:
   - Every phase adds focused automated tests (Desktop unit/policy tests, Runtime & Rust `system-service` unit/integration tests) and passes `cargo fmt -- --check`, `cargo clippy --all-targets -- -D warnings`, workspace typecheck, focused test suites, and cross-platform GitHub Actions verification (Ubuntu 24.04 + Windows 2025).

---

## Phase 2115 (Phase A): Desktop Cross-Platform Shell & Packaging Parity

1. **Theme-aware Tray Icon**:
   - Extend `createLunarTrayIconPng(size, options)` in `apps/desktop/src/tray.ts` to support explicit foreground RGB color (`dark` vs `light` monochrome crescent).
   - Keep `setTemplateImage(true)` on macOS; on Windows/Linux pick light crescent on dark OS themes (`nativeTheme.shouldUseDarkColors`) and dark crescent on light themes, and update live on `nativeTheme.on("updated")` with clean teardown on `dispose()`.
2. **Windows Taskbar Overlay Badge**:
   - Add pure-TS in-memory PNG badge generator `createTaskbarBadgeOverlayPng(count)` (reusing the shared minimal PNG encoder in `apps/desktop/src/tray.ts`).
   - On `win32`, update `window.setOverlayIcon(...)` instead of calling the no-op `app.setBadgeCount(count)`; keep `app.dock.setBadge` on macOS and `app.setBadgeCount` on Linux.
3. **Cross-Platform Interactive Region Screenshot Capture**:
   - Keep macOS `/usr/sbin/screencapture -i -x` fast path.
   - Add an owned, CSP-compliant Electron fullscreen region-selection overlay (`?wanexRegionCapture=1`, `apps/desktop/src/quick-ask/region-capture.ts` + `apps/desktop/src/renderer/quick-ask/region-capture-view.tsx`) for Windows/Linux that freezes the active display snapshot, lets the user drag-select a rectangle (or press `Esc` / right-click to cancel), and crops in main process via `nativeImage.crop(rect)` at full display `scaleFactor`.
   - Maintain strict owned-main-frame IPC sender authorization and clean window disposal.
4. **Windows Integrated Lunar Window Chrome (`titleBarOverlay`)**:
   - Extend `WebWindowChrome` (`apps/assistant-host/src/web-host/window-chrome.ts`) with `"integrated-windows"`.
   - On `win32`, configure `titleBarStyle: "hidden"` + `titleBarOverlay` (transparent background, theme-synced symbol color, height 44px) and live-sync symbol color on `nativeTheme.on("updated")`.
   - Add `html[data-window-chrome="integrated-windows"]` drag region and right-side caption-control inset rules in `packages/assistant-ui/src/ui/navigation/styles.module.css` and `packages/assistant-ui/src/ui/settings/styles.module.css`.
   - Enable `setVisibleOnAllWorkspaces(true)` safely on Quick Ask across platforms (passing `{ skipTransformProcessType: true }` only on `darwin`).
5. **Unified Desktop Target Registry**:
   - Extract `apps/desktop/scripts/targets.mjs` as the single source of truth for Desktop packaging targets (`darwin-arm64`, `darwin-x64`, `win32-x64`, `win32-arm64`), aligning `credentialTarget` (`@napi-rs/keyring-win32-arm64-msvc`) and `terminal-artifact` (`node-pty` prebuilds).

---

## Phase 2116 (Phase B): Windows ConPTY + Safe Cross-Platform Executable Resolution + Worktree Lock Fix

1. **Rust Windows ConPTY in `crates/system-service/src/workspace_child/pty.rs`**:
   - Add `Win32_System_Console` and `Win32_System_Pipes` features to existing `windows-sys` dependency (zero new crates).
   - Implement `#[cfg(windows)]` `run_terminal_child` using `CreatePseudoConsole`, `ResizePseudoConsole`, `ClosePseudoConsole`, `STARTUPINFOEXW` + `PROC_THREAD_ATTRIBUTE_PSEUDOCONSOLE` + `STARTF_USESHOWWINDOW(SW_HIDE)`, `CREATE_SUSPENDED` + `ChildOwnership` (`JobObject` with `KILL_ON_JOB_CLOSE`), sharing the exact same framing protocol and `run_terminal_child_loop` as Unix.
   - Add `STARTF_USESHOWWINDOW(SW_HIDE)` via explicit startup info or keep pipe children headless on Windows without using `CREATE_NO_WINDOW` (compatible with Low-Integrity restricted tokens).
2. **Unlock Runtime PTY Capability on Windows**:
   - Remove the `platform !== "win32"` hard-disable in `packages/runtime/src/execution/native-environment.ts` and `packages/runtime/src/execution/native-process.ts`.
   - Enable `crates/system-service` Windows PTY tests and Runtime PTY tests on Windows.
3. **Safe Cross-Platform Executable Resolution (No Shell Injection)**:
   - Add `packages/runtime/src/execution/executable-resolution.ts`:
     - POSIX: canonicalize via `PATH` + `X_OK`.
     - Windows: search `PATH` with `PATHEXT` (`.EXE`, `.COM`, `.CMD`, `.BAT`). Directly execute `.exe`/`.com`; safely parse standard Node/npm/pnpm `.cmd` shims (`"%dp0%\..."` -> `[node.exe, script.js]`) without spawning `cmd.exe`, eliminating shell metacharacter injection while allowing `npm`, `pnpm`, `npx`, `yarn`, `tsc`, `vitest`, `eslint`, `prettier` to work natively under `workspace_exec`.
   - Wire into `NativeExecutionProcess` / `WorkspaceExecTool` and review `DESKTOP_WORKSPACE_COMMAND_PROGRAMS` so cross-platform dev toolchains work cleanly without introducing shell string entrypoints.
4. **Windows Linked Worktree Mutation Lock Compatibility**:
   - Update `crates/system-service/src/workspace_lock.rs` so linked worktree locking on Windows does not fail when `.git` marker is read-only under a sandbox (keeping Unix read-only `flock` behavior intact).

---

## Phase 2117 (Phase C): Three-Platform Native OS Sandbox Backends + Unified Platform Selection

1. **Structured Sandbox Spec on `workspace-child` StartFrame (`crates/system-service/src/workspace_child/sandbox/`)**:
   - Extend `StartFrame` with an optional, strictly validated `sandbox` field (`mode`: `"read_only" | "workspace_write"`, `writable_roots`, `read_only_subpaths`, `network`: `"denied" | "unrestricted"`, `temp_dir`).
   - **Linux backend (`sandbox/linux.rs`)**:
     - Pure kernel syscalls via `libc::syscall` (zero external crates or binaries):
       - **Landlock** (ABI v1–v5 best-effort probe, fail-closed if kernel reports `NotEnforced` / `ENOSYS`): allow read-only across host + write access restricted strictly to authorized `writable_roots` (minus `read_only_subpaths` like `.git`) + private temp dir + `/dev/null`.
       - **Seccomp-BPF** (when `network == "denied"`): `PR_SET_NO_NEW_PRIVS` + BPF filter blocking `socket(AF_INET | AF_INET6 | AF_PACKET | AF_NETLINK | AF_VSOCK)` with `EACCES`/`EPERM` while permitting `AF_UNIX`, supporting both `x86_64` and `aarch64` Linux.
   - **Windows backend (`sandbox/windows.rs`)**:
     - Pure `windows-sys` (`Win32_Security`, `Win32_Security_Authorization`, `Win32_System_Threading`) following the proven `WRITE_RESTRICTED` + Low Integrity + ACL design:
       - Derive deterministic workspace capability SID (SHA-256 -> `S-1-4-...`) and per-invocation private temp SID.
       - Apply Low Mandatory Label + capability SID write ACE + world `DENY FILE_DELETE_CHILD` on authorized writable roots & private temp dir (fail-closed on any Win32 error; reject overlap between workspace and temp root; skip already-present standing workspace ACEs; revoke temp ACE and remove private temp dir on exit).
       - Build restricted token via `CreateRestrictedToken(DISABLE_MAX_PRIVILEGE | WRITE_RESTRICTED)` (no `LUA_TOKEN` so built-in Administrator/CI accounts work) with `[LogonSid, Everyone]` in `read_only` mode and `[LogonSid, Everyone, WorkspaceSids..., TempSid]` in `workspace_write` mode, downgraded to Low Integrity (`S-1-16-4096`), with `TokenDefaultDacl` configured.
       - Spawn via `CreateProcessAsUserW` (with `STARTF_USESHOWWINDOW(SW_HIDE)`, no `CREATE_NO_WINDOW`) suspended, attach to `ChildOwnership` `JobObject`, resume.
2. **Runtime OS Sandbox Providers & Unified `PlatformSandboxExecutionEnvironment`**:
   - Add `LinuxSandboxExecutionEnvironment` (`kind: "linux-sandbox"`, `isolation: "os"`, `filesystem: "os"`, `network: "os"`, `pty.supported: true`) and `WindowsSandboxExecutionEnvironment` (`kind: "windows-sandbox"`, `isolation: "os"`, `filesystem: "os"`, `network: "none"`, `pty.supported: true`) in `packages/runtime/src/execution/`.
   - Add `createPlatformSandboxExecutionEnvironment` selector in `packages/runtime/src/execution/` (darwin -> Seatbelt, linux -> LinuxSandbox, win32 -> WindowsSandbox).
3. **Enable Full `workspace_exec` + `isolated_workspace` Parity in Assistant Host & Desktop**:
   - Update `apps/assistant-host/src/workspace/model.ts` & `controller.ts` to accept `"platform-sandbox"` (alongside `"macos-seatbelt"` and `"native"`).
   - Check `isolation.enforcement === "os" && filesystem.enforcement === "os"` for `workspace_exec` (never faking `network.enforcement`: when `capabilities.network.enforcement !== "os"`, `workspace_exec` and `permissions.ts` honestly report `network.commandAccess: "unrestricted"` rather than claiming OS network denial).
   - Update `apps/desktop/src/main.ts` to enable `executionEnvironment: "platform-sandbox"` and `commandPrograms: [...DESKTOP_WORKSPACE_COMMAND_PROGRAMS]` across **macOS, Windows, and Linux**!
4. **Full Verification & Cross-Platform CI Proof**:
   - Local macOS: `cargo fmt -- --check`, `cargo clippy --all-targets -- -D warnings`, `cargo test -p wanex-system-service`, workspace typecheck, affected Desktop / Runtime / Assistant-Host / Workspace test suites.
   - Remote GitHub Actions CI: push to `main` to verify all 10 Ubuntu 24.04 jobs (including real Linux Landlock + Seccomp integration tests!), and dispatch `windows-installed.yml` (Windows 2025) to verify real Windows ConPTY + Windows Restricted Token/ACL sandbox + Desktop tests end-to-end!
