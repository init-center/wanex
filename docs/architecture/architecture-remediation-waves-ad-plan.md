# Wanex Architecture Remediation Plan (Waves A–D / Phases 2118–2121)

## Goal

Eliminate remaining P0 security, durability, and runtime correctness bugs, close residual cross-platform parity gaps, remove structural over-defensive bloat, and decompose oversized/duplicated modules across `crates/system-service`, `packages/*`, and `apps/*` — verified end-to-end on **macOS (local)**, **Ubuntu 24.04 CI**, and **Windows 2025 CI** after each wave.

Architectural principle: **enforce real invariants once at the true boundary with zero compatibility debt, zero duplicate stacks, and truthful per-platform capability reporting.**

## Course-Correction Guardrail

1. **Shortest user/runtime journey advanced**:
   - Wave A secures durable SQLite WAL storage, closes OS sandbox & filesystem boundary escapes (`.git`, `/dev/ttys`, root removal, `io_uring`, real Windows `npm.cmd`/`cmd-shim`, `openLocalBrowser`), and fixes user-visible P0 breakages (Windows workbench chrome overlap, tray-closed Quick Ask/Screenshot crash, broken Schedule assistant picker, silent card submit failures, stuck reconnect banner).
   - Wave B removes the redundant `node-pty` stack by moving Desktop Workbench Terminal onto the already-shipped Rust `wanex-system-service` PTY, unifies target registries, enables Linux Desktop CI/packaging, and eliminates cross-platform UX/shortcut/multi-monitor/tray/notification discrepancies.
   - Wave C removes the 65k-line `typify` Rust RPC glue + 4-pass JSON round-trip, drops rigid `Object.keys.length` & unbounded recursive validation, moves `ProfileTrustStore` into SQLite, deletes the dead `@wanex/assistant-host/desktop-host` entrypoint, and extracts 4.2k lines of 3D QR shaders out of cold-start `app.js`.
   - Wave D consolidates duplicated Rust/Runtime/Host/UI pipelines and decomposes monolithic >1,000-LOC files along clean ownership seams.
2. **Existing owners & package count**:
   - **Zero new packages, zero new Rust crates.** Net removal of `node-pty` from `apps/desktop`, dead `apps/assistant-host/src/desktop/`, and the 65k-line `crates/system-service/src/generated/storage_rpc.rs` (plus `wanex-storage-rpc-codegen` if superseded).
3. **Resource ownership**:
   - All Rust handles (`OwnedHandle`, `PseudoConsoleGuard`, `PreparedLinuxSandbox`, `PreparedWindowsSandbox`), async stdin writer threads, and Windows temp-dir ACL grants use RAII `Drop` guards with deterministic cleanup.
   - `createWanexApp` disposes owned `runtime` and `conversationOperations` on any post-bootstrap failure.
   - Desktop main owns a single session-lifetime `navigationPolicy` and `DesktopWindowRegistry` independent of transient main `BrowserWindow` lifecycle.
4. **Executable acceptance**:
   - Every wave adds focused regression tests proving each fixed bug before/after, runs `cargo fmt -- --check`, `cargo clippy --all-targets -- -D warnings`, `cargo test -p wanex-system-service --locked`, workspace `typecheck`, `audits`, `artifacts-sdk` (when public APIs change), affected package/app test suites, and passes **both** GitHub Actions `Cross-Platform Release Gate` (Ubuntu 24.04) and `Windows Installed Acceptance` (Windows 2025).

---

## Wave A (Phase 2118): P0 Security, Durability, Sandbox & Runtime/UI Correctness

### A1. Rust Storage, File Attributes & Process Supervision (`crates/system-service`)
- **SQLite WAL activation**: Move `PRAGMA journal_mode = WAL` out of the transactional `schema.sql` batch into non-transactional `initialize_schema()` with explicit verification (`journal_mode == "wal"`); add assertions in `db/tests.rs` and `tests/system_service/database.rs`.
- **SELinux xattr compatibility**: Whitelist `security.selinux` on Linux in `workspace_file_attributes.rs` and treat `ENOTSUP`/`EOPNOTSUPP` as absent xattrs/ACLs.
- **Async initial stdin & framing/reliability fixes**:
  - Pump `stdin_bytes` on a dedicated writer thread *after* spawning stdout/stderr/control readers and emitting `ReadyFrame` in `runner.rs` (handling `BrokenPipe` cleanly).
  - Set `FD_CLOEXEC` on Unix `openpty` master/slave FDs in `pty.rs`.
  - Fix Windows ConPTY `hStd* = NULL`, load `ReleasePseudoConsole` when available (and avoid blocking `ClosePseudoConsole` before Job teardown on `final_deadline_reached`), preserve `last_os_error()` on spawn failure, and wrap Windows pipe handles in RAII guards with `PROC_THREAD_ATTRIBUTE_HANDLE_LIST`.
  - Use bounded frame reading (`fill_buf`/`consume`) in `workspace_child/protocol.rs`, retry `ErrorKind::Interrupted` in `spawn_output_reader`, fix `OutputState` (`VecDeque` ring buffer + skip retaining in streaming mode), fix `GetLastError()` clobbering in `ownership.rs`, treat idempotent repeat `terminate` gracefully, fix `hidepid` `EACCES`/`EPERM` handling in `process_group.rs`, fix `events.rs` dropped filters, fix `resources/content.rs` DB-before-disk/double-fsync ordering, and fix `workspace_snapshot.rs` read-only `.git` lock opening.

### A2. Three-Platform OS Sandbox & Filesystem Boundary Hardening (`crates/system-service`, `packages/runtime`, `packages/workspace`)
- **Linux `sandbox/linux.rs`**:
  - Block `io_uring_setup` / `io_uring_enter` / `io_uring_register` and `x32` syscall bit (`0x4000_0000`) in Seccomp BPF.
  - Enable Landlock ABI v4 (`handled_access_net`), v5 (`IOCTL_DEV`), and v6 (`scoped` signal/abstract Unix socket) progressively by kernel ABI.
  - Remove broad `/dev/pts` write grant in terminal mode; create `temp_dir` if missing; strip dir-only flags for non-dir roots.
  - Enforce `read_only_subpaths` (`.git`) via read-only bind mounts in unprivileged user+mount namespace when available, or honestly fail closed when `read_only_subpaths` cannot be kernel-enforced (with truthful Landlock fallback handling where `git_worktree` requires it).
- **Windows `sandbox/windows.rs`**:
  - Fix alignment UB in `query_logon_sid` & `set_token_default_dacl` (`vec![0usize; ...]`).
  - Fix `\\?\UNC\` canonicalization and run `windows_paths_overlap` *after* canonicalization.
  - Fail closed when `spec.network == "denied"` is passed to Windows helper.
  - Enforce `read_only_subpaths` via explicit `DENY_ACCESS` write/delete ACE for capability SIDs + Medium Mandatory Label SACL.
  - Add idempotent ACE/label inspection + per-path exclusive file lock before `SetNamedSecurityInfoW` (eliminating per-command full-tree ACL re-propagation) and revoke temp-dir ACEs in `Drop`.
- **macOS Seatbelt & `NativeExecutionFileSystem` & `executable-resolution.ts`**:
  - Remove unconditional `(allow file-read* file-write* (regex "^/dev/ttys[0-9]+$"))` from `macos/policies.ts:315` and deduplicate repeated Seatbelt rules; preserve unresolved `argv[0]` while supplying `realpath` of program and `PATH` entries to Seatbelt; allocate scoped `ownedTempDir` on writable macOS scopes.
  - Fix `NativeExecutionFileSystem` `remove()` canonical root protection, case-insensitive `contained()` on macOS/Windows, `copyFile(overwrite: true)` `"create"` authorization, and `readRange` `O_NOFOLLOW`.
  - Fix `executable-resolution.ts` for real `cmd-shim` (`endLocal & ... &`) and `npm.cmd` (`FOR /F`), dotted binaries (`python3.12`), non-PE `PATHEXT` scripts, `path.win32` usage, and wire it into direct spawn paths (`executeDirect` & `NativeManagedExecutionProcess`).
  - Fix `NativeExecutionEnvironment` PTY capability/policy admission (`managedProcess`), `#start` close-race, unhandled rejections on abort/timeout, and `platform` forwarding.
  - Fix `packages/workspace` (`inspectWorkspaceFiles` `serviceArgsPrefix`, `normalizeWorkspaceRelativePath` drive-relative `C:foo`, `LocalRepositoryLocator` `..worktrees`, `GitCommandClient` rejected cache eviction + chunked `check-attr`, Windows case comparison) and `packages/app/src/app.ts` startup `dispose()` on error.

### A3. Host, Desktop & Assistant UI P0 Fixes (`apps/assistant-host`, `apps/desktop`, `packages/assistant-ui`)
- **Host/Desktop**:
  - Fix Windows URL metacharacter injection in `apps/assistant-host/src/cli/open.ts` (`rundll32.exe url.dll,FileProtocolHandler`).
  - Fix `isolated-child.ts` empty `commandPrograms` crash and `full_access` handling; support multi-drive `fullAccessRoots` on Windows.
  - Decouple Desktop `navigationPolicy` from transient main `BrowserWindow` so Quick Ask & Region Capture work after closing main window to tray; fix secondary window localization/external-URL/clipboard authorization, `cards/manager.ts` open race/leak, and dark-mode `titleBarOverlay` on main window recreate.
- **Assistant UI**:
  - Fix Windows `titleBarOverlay` overlapping Workbench `×`/`+` buttons, remove bogus `right: 148px` on left `.settings-nav-toggle`, and scope macOS traffic-light padding/drag regions strictly to `integrated-macos` / `integrated-windows`.
  - Fix `SchedulesSection` `list-assistants` parsing (`kind === "web.assistant-library"`) via shared `parseAssistantLibraryOutput` helper and allow retry after failure.
  - Fix `submitCardMessage` in `app.tsx` to propagate `dispatch` boolean failure to `A2uiCard`, `HtmlArtifactCard`, and `McpAppCard`.
  - Fix `retrySnapshot()` in `use-snapshot-sync.ts` to reset `streamState` to `"unavailable"` on failure.
  - Fix `inFlightActionKey` for `remove-conversation-attachment` (`resourceId`) and `update-preferences` (coalesce/keyed instead of dropping), and preserve `TeamDraft` fields (`queued`, `discussionStyle`, `admissionKey`) on adopt/use-draft.

---

## Wave B (Phase 2119): Cross-Platform Parity, Unified PTY & Linux Desktop Packaging

1. **Retire `node-pty` in Desktop Workbench**:
   - Route `apps/desktop/src/workbench/owner.ts` terminal tabs through `NativeChildSupervisor.startTerminal` backed by the already-packaged `wanex-system-service` binary.
   - Delete `node-pty` dependency, `apps/desktop/scripts/terminal-artifact.mjs`, and separate terminal prebuild staging/verification.
   - Fix Windows Workbench Terminal `terminalEnvironment()` allowlist (`USERPROFILE`, `APPDATA`, `LOCALAPPDATA`, `ProgramFiles`, `ProgramData`, `OS`, `NUMBER_OF_PROCESSORS`) and shell validation (`COMSPEC`/PowerShell on Windows, `/bin/sh` fallback on Linux).
2. **Unified Desktop Target Registry & Linux Desktop CI**:
   - Make `apps/desktop/scripts/targets.mjs` the single source of truth imported by `build.mjs`, `distribute.mjs`, and `credential-artifact.ts`, covering `darwin-arm64`, `darwin-x64`, `win32-x64`, `win32-arm64`, `linux-x64`, and `linux-arm64`.
   - Add Linux Desktop distribution (`tar.gz`/AppImage) in `distribute.mjs` and enable `desktop: true` on `ubuntu-24.04` in `.github/workflows/desktop.yml`; align `packages/runtime/src/bootstrap/artifacts.ts` (`linux-arm64`) and `apps/tui/scripts/distribution.mjs`.
3. **Desktop Shell & UI Cross-Platform UX Parity**:
   - Multi-monitor Region Capture (coordinated per-display overlays, reliable fallback distinct from cancel, re-query macOS screen permission *after* `screencapture` error, restore Quick Ask visibility on cancel).
   - Tray/menu/notification/badge fixes (`@2x` Retina/HiDPI tray icon, unified menu & shortcut constants, remove macOS-only `role: "zoom"` on Win/Linux, add Help→About, localize & retain Windows overlay badge across main-window close/reopen, reopen main window on notification click, check Windows microphone permission).
   - Assistant UI shortcuts & accessibility: centralize `formatShortcut()` (`⌘N` on macOS, `Ctrl+N` on Win/Linux — fixing `CtrlN`), exclude `[data-ui-terminal]`/`[role="menu"]`/`[role="listbox"]`/IME/Shift/Repeat from global Approval hotkeys `Y`/`N`/`A` with unified error feedback, surface `permissions.execution.network.commandAccess` honestly in `permissions.tsx`, and pair `[data-motion="reduce"]` across all CSS modules + `MagicTreeQr`.
   - Cross-surface alignment: align `DESKTOP_WORKSPACE_COMMAND_PROGRAMS` per platform without duplication, expose opt-in `platform-sandbox` & user skills in Web Host CLI, and add Gemini preset + OS user-data default dir in TUI.

---

## Wave C (Phase 2120): De-Ceremonialization, Over-Defense Removal & Architecture Slimming

1. **Eliminate Rust Storage RPC 4-Pass Deserialization & 65k-Line `typify` Glue**:
   - Replace `crates/system-service/src/generated/storage_rpc.rs` (65,275 lines), runtime 329 KB schema walker (`rpc/protocol.rs`), and 193 `project_wire` double-roundtrips with direct typed `serde` deserialization (`#[serde(deny_unknown_fields)]` + compact `RequiredNullable<T>` where required-nullable semantics apply) while keeping `schemas/storage-rpc/storage-rpc.schema.json` verified by contract tests and TS codegen.
   - Replace hand-rolled `serde_json::Value` `exact_keys` object-walking in `execution_environment.rs`, `sessions/binding.rs`, `sessions/model_reasoning.rs`, and `model_options.rs` with typed serde structs; convert `workspace_child` `ControlFrame` to a tagged enum and clean up `main.rs` CLI parsing.
2. **Remove Over-Defensive Patterns in TS Packages & Apps**:
   - Replace 21+ brittle `Object.keys(...).length !== N` / `hasExactKeys` wire checks with required-field/type validation.
   - Add explicit depth guards to `isJsonValue` and `canonicalJson` (fixing stack-overflow DoS) and remove redundant post-`JSON.parse` walks.
   - Give `ExecutionCleanupRequiredError` cause/context; stop blanket `catch {}` error erasure in Host HTTP routes (`skills`, `mcp`, `providers`, `audio-speech`) and unify HTTP error envelopes on `{ ok: false, error: { code, message } }`.
   - Fix `GeminiAdapter` error events & bound `httpProviderError` body reads; fix `packages/storage` transport timeouts/buffer caps/body cancel; fix `packages/extension` load-failure classification and `AbortSignal` handling.
3. **Architecture Hygiene & Cold-Start Slimming**:
   - Move `ProfileTrustStore` (`workspace-task-profile-trust-v2.json`) into SQLite via `assistant.configuration` (fixing queue poisoning and SQLite source-of-truth compliance).
   - Remove dead entrypoint `@wanex/assistant-host/desktop-host` (`apps/assistant-host/src/desktop/`).
   - Split 4,238 lines of 3D WebGPU/WebGL QR shaders (`tree-qr-*`) out of cold-start `app.js` via lazy bundle/entry loading.
   - Unify Desktop IPC registration helper (`createDesktopIpcRegistry`), scope `preload.ts` bridges by window role, and remove redundant preload validation + 200ms hover polling in Card Popout.

---

## Wave D (Phase 2121): Code Elegance, Duplication Removal & God-File Decomposition

1. **Rust Deduplication & Decomposition (`crates/system-service`)**:
   - Unify `workspace_child` pipe/terminal spawn & control loops, Windows Job Object lifecycle (`ownership.rs`), single `OwnedHandle` RAII guard, `rpc/transport.rs` single/serve dispatch, `events.rs`/`event_store.rs` inserts, and shared JSON-lines/SHA-256/fsync helpers; remove `.wanex/locks/targets/` repo subdirectory pollution in `workspace_transaction.rs` and decompose `workspace_transaction.rs`.
2. **Runtime & Host Deduplication (`packages/runtime`, `packages/storage`, `apps/assistant-host`)**:
   - Unify `NativeChildProcess` & `NativeChildTerminalProcess`, `MacosSeatbeltExecutionEnvironment` & `HelperSandboxEnvironmentCore`, single `AsyncEventQueue`, chunk-array buffering in `BoundedExecutionCapture`/`FrameDecoder` (eliminating $O(N^2)$ `Buffer.concat`), shared `streamProviderSse()` helper, declarative `router.ts` table, shared `provider/audio-config.ts`, unified credential retirement helper, batched `stat`/`git ls-files` in `explorer.ts`, and break internal `runtime` module cycles + `packages/storage/codec-model-evidence.ts` layer leak.
3. **Assistant UI Decomposition & Cleanup (`packages/assistant-ui`)**:
   - Split `app.tsx` (2,615 LOC) into focused hooks/subtrees (`useShellActions`, `useWorkbenchState` discriminated state, `OrdinaryComposer` isolating keystrokes so `React.memo(ConversationTimeline)` works, `useVoiceAndSpeech`).
   - Extract shared `useSandboxIframeBridge` (`HtmlArtifactCard` + `McpAppCard`), shared voice-preset dialog controller (`voice-input-card` + `voice-output-card`), and split `memory.tsx` (1,437 LOC).
   - Fix remaining stale closures, mount/epoch guards, `t`-in-deps, `CSS.highlights` ownership, `toast.tsx` timer resets, UTC vs local usage boundaries, and consolidate Desktop hardcoded strings into `localization/resources.ts`, legacy CSS tokens into Lunar tokens, and duplicated UUID/format utilities into `ui/shared/`.

---

## Non-Goals

- No backward-compatibility shims for removed dead APIs (`@wanex/assistant-host/desktop-host`, `node-pty` workbench adapter, legacy CSS token aliases).
- No weakening of Electron CSP, sandbox, or capability honesty invariants.
- No fake Windows OS network isolation claims (Windows `network.enforcement` remains `"none"` unless a true OS firewall/AppContainer backend is added).
