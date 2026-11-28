# Deep Architecture, Correctness & Code-Elegance Remediation Plan (Waves 1–4)

## 1. Context & Objective

Following the initial Over-Defensive Programming Cleanup Plan (Phases 2107–2110), a full-repository 4-layer audit (~350,653 non-test LOC across Rust `crates/`, 21 TypeScript packages, Desktop, Assistant UI, Host, TUI, CLI, and Server) identified remaining **active correctness bugs**, **resource/process leaks**, **底层 Rust/SQLite throughput bottlenecks**, **frontend render & packaging architecture flaws**, **residual over-defense**, and **code-elegance debt** (god files, extreme 400–1,272-char single-line compression, duplicated subsystems).

This plan executes remediation strictly from highest safety/correctness leverage to structural polish across **4 sequential waves (Phases 2111–2114)** under Wanex's **Best-Practice-First Policy** (`AGENTS.md`).

---

## 2. Preserved Security & Correctness Invariants (Non-Negotiable)

Every wave preserves all foundational invariants without exception:
- OS sandbox enforcement (`sandbox-exec`/Seatbelt), `..`/absolute/symlink/NUL path rejection, dev+ino root identity checks, per-root effect authorization, and in-flight file-read revocation fencing.
- SQLite single source of truth, active session-turn lease fencing, CAS preconditions, streaming UTF-8 decoding, and `STORAGE_RPC_SCHEMA_SHA256` handshake.
- Secret non-persistence & redaction (allowlisted summary keys, `slot.source.kind === "keep"`, MCP header non-leakage, attachment response top-level key checks).
- Multimodal resource integrity (final SHA-256 verification before provider dispatch; immutable references only).
- Electron security (`sandbox: true`, `contextIsolation: true`, `nodeIntegration: false`, `webSecurity: true`, Main-side IPC input & `senderFrame === mainFrame` guards, `shell.openExternal` allowlist, Workbench origin isolation).
- Structural AST enforcement (`scripts/audit/execution-boundary-policy.mjs`, `scripts/toolchain/renderer-boundary.test.mjs`).

---

## 3. Four-Wave Roadmap

### Wave 1 (Phase 2111) — Active Correctness Bugs, Leaks & Invariant Violations

Target: Immediately fix every verified active bug, safety/ambiguity violation, memory/subprocess leak, and silent failure across Runtime, App, Storage, MCP, Rust, Host, TUI, UI, and Desktop.

1. **Paid-effect ambiguity preservation (4 media-generation adapters)**:
   - `packages/runtime/src/media-generation/{openai-images,openrouter-images,volcengine-seedream,gemini-image}.ts`: stop catching post-POST `readBoundedResponse`/`parseOutputs` errors into `rejected("invalid_provider_response")`; allow post-POST transport/parse failures to propagate into `MediaGenerationAmbiguousSubmissionError` → `recovery_required` (matching `openai-responses-image.ts`), while preserving explicit non-2xx HTTP rejection (`rejectedHttp`).
2. **Remote HTTP Host graceful drain & LLM SSE safety**:
   - `packages/runtime/src/host/remote-http.ts`: `signalDrainProgress()` must check `state === "closed" || (pendingHandshakes === 0 && inFlightRequests === 0)` before resolving `waitForDrain()`.
   - `packages/runtime/src/provider/adapters/{openai-compatible,openai-responses,anthropic}.ts`: pass bounded `ProviderStreamLimits` to `parseServerSentEvents` (matching `gemini.ts`).
   - `packages/runtime/src/provider/adapters/gemini.ts`: remove closed-world `Object.keys(part)` rejection so benign new Google API fields do not fail paid streams mid-flight, and preserve underlying fetch `cause`.
3. **Context monitor crash loop & false-positive read-model heuristic**:
   - `packages/app/src/context-monitor.ts`: handle `#tick()` rejections safely instead of emitting unhandled rejections in a 1s crash loop.
   - `packages/app/src/read-model.ts`: replace `JSON.stringify(inputs).includes('"client"')` with structured inspection of `origin?.metadata` so user message text containing `"client"` never triggers false positives.
4. **Runtime, MCP, Control-Plane, Storage & Workspace resource/listener leaks**:
   - `packages/runtime/src/execution/worker/turn-control-observer.ts` & `agent-runtime/runtime.ts` & `worker/session-turn.ts`: retain and `.close()` `TurnControlEventObserver` on `stop()`, and filter/scope polling cleanly.
   - `packages/runtime/src/config/core.ts` & `packages/runtime/src/jobs/worker-loop.ts`: filter `type: "config.updated"` in `pollInvalidationsOnce` and remove `abort` listeners on `stop()`.
   - `packages/mcp/src/server/http-host.ts`: register `transport.onclose` before `await transport.handleRequest(...)` and enforce bounded session capacity / idle TTL eviction.
   - `packages/storage-control-plane/src/{transport-pool,remote-storage}.ts`: prevent post-close transport leaks, add bounded LRU/failure eviction, map downstream transport exceptions to structured HTTP error responses, and parse `Bearer` case-insensitively while rejecting blank tokens.
   - `packages/storage/src/transport-local-command.ts`: attach `child.stdin.on("error", ...)` and `windowsHide: true` to prevent unhandled `EPIPE` crashes.
   - `packages/workspace/src/transaction/process-executor.ts`: clear `setTimeout` inside `waitForClose`.
   - `packages/plugin/src/internal-validation.ts`: fix `expectPositiveNumber(0.5)` returning `0` and add cycle guard in `isJsonValue`.
5. **Rust production panic & Unicode snippet indexing bug**:
   - `crates/system-service/src/workspace/task/finalization.rs`: replace `.unwrap()` when both `proposal_id`s are `None` with explicit `SystemServiceError::Invariant`.
   - `crates/system-service/src/session_search.rs`: compute snippet boundaries in original char coordinates instead of expanded `to_lowercase()` offsets.
6. **Assistant / Host / TUI / Server / UI / Desktop active bugs**:
   - `apps/tui/src/full-screen/controller.ts`: stop self-triggering infinite canonical refresh loop by ignoring `command_completed`/`command_rejected` in `handleSurfaceEvent` (and keeping `canonicalRefreshQueued` / re-entrancy safe).
   - `apps/assistant-host/src/channels/manager.ts`: resolve scheduled turn channel pushes beyond 30 runs (via durable turn origin metadata / paginated occurrence scan instead of `limit: 30` ascending scan).
   - `apps/assistant-host/src/application/assistant.ts` & `apps/server/src/start.ts`: accept explicit `storeDir` for injected persistent storage so `apps/server` retains Skill Library and MCP default working directories.
   - `apps/assistant-host/src/team/adapter.ts`: protect `writeTeamTitle` with CAS (`compareAndApplyConfigMutations`).
   - `apps/desktop/src/assistant/owner.ts`: pass already-validated IPC DTOs directly instead of re-wrapping into `parseRequest` and silently dropping 7 remote search filters (`archivedOnly`, `role`, `sinceMs`, `untilMs`, `assistantId`, `sourceKind`, `channelId`).
   - `packages/assistant-ui/src/client/http-client.ts`: read `payload.error?.message ?? payload.message` in `hostResponseError` so audio STT/TTS errors surface clearly.
   - `packages/assistant-ui/src/application/surface.ts`: unify the 4 divergent read-only action lists into one authoritative table, closing the `read-workspace-change` catch-path writer-queue violation and wrong fallback error text.
   - `packages/assistant-ui/src/ui/settings/channels.tsx` (StrictMode `assistantsLoaded` race), `packages/assistant-ui/src/ui/shell/app.tsx` (`onUseDraft` missing `setTeamDraftRevision`), and `apps/desktop/src/quick-ask/manager.ts` (`pendingCapture` double-attach on `alreadyLoaded`).

---

### Wave 2 (Phase 2112) — Rust System Service & SQLite Throughput Architecture

Target: Eliminate the primary backend latency/contention ceilings across `crates/system-service` and `packages/storage`.

1. **SQLite transaction, pragma & statement-cache architecture**:
   - Switch `begin_write_transaction` (`crates/system-service/src/db.rs`) from `TransactionBehavior::Deferred` to `TransactionBehavior::Immediate`; add a dedicated read-snapshot helper for multi-query reads.
   - Set `PRAGMA synchronous = NORMAL` in WAL mode; move per-connection `PRAGMA foreign_keys = ON` to connection creation; convert hot queries from `.prepare()` to `.prepare_cached()`.
   - Surface `is_sqlite_busy` as explicit `"sqlite_busy"` error code in `rpc/response.rs` and match on structured error code in `packages/storage/src/rpc-store-base.ts` instead of English substring matching.
2. **Eliminate Rust RPC triple-deserialization & TS double `JSON.parse`**:
   - Replace `value.clone()`, untagged 232-variant mega-enum backtracking, and 199× `project_wire` double-serde in `crates/system-service/src/rpc/` with direct `command`-dispatched deserialization and direct response serialization.
   - Parse each stdout response line once in `packages/storage/src/transport-local-persistent.ts` and retain a bounded `stderr` ring buffer for crash diagnostics.
3. **Remove lock-held disk `fsync` & spin-sleep stalls + fix SQLite query & index bottlenecks**:
   - Move immutable file write/`fsync` outside `BEGIN IMMEDIATE` in `crates/system-service/src/resources/content.rs`.
   - Remove the 5–10s `workspace_apply_claim_gate` spin-sleep in `workspace/apply_claim.rs` and fix `prepare_image_resource` N-roundtrip chunked read loop.
   - Fix 2N+1 / N+1 query loops (`workspace/transaction/mod.rs`, `workspace/task/query.rs`, `session_accounting.rs`, `config.rs`), replace non-sargable `substr(key, 1, length(?))` with range bounds (`key >= ? AND key < ?`), add missing indexes / prune 10 duplicate indexes in `schema.sql`, and avoid unconditional DDL on every `SystemService::open()`.
4. **Canonical JSON convergence**:
   - Standardize Rust canonical JSON (`util.rs`, delete copy in `plan/validation.rs`) onto `serde_json_canonicalizer` (RFC 8785) so Rust and TS digests match across floats and Unicode keys.

---

### Wave 3 (Phase 2113) — Frontend Render Pipeline, Asset Packaging & UI Read-Path N+1 Architecture

Target: Eliminate streaming token full-tree re-renders, remove 8.15 MiB committed build blobs and 10.5K LOC test harness from production bundles, and collapse 200+ RPC N+1 read avalanches.

1. **Streaming & React render performance**:
   - Move `transientAssistant` deltas out of root `Snapshot` into a fine-grained external store (`useSyncExternalStore`) subscribed only by the active streaming row; fix render-time `setWarmSandboxSessions` mutation in `app.tsx`; memoize root contexts, `ConversationTimeline`, `ProductRenderer`, and `sessionNavigation`.
   - Unify Desktop's dual competing snapshot sync machines (`AssistantDirectory` + `useSnapshotSync`); scope `workbench/view.tsx` `MutationObserver` off `document.body`; fix Electron Main cold-reopen IPC readiness, stale `windowNavigation` closure, persistent `will-download` listener accumulation, and `QuickAskView` streaming reconciliation.
2. **Asset packaging, code-splitting & production test-harness removal**:
   - Stop committing 8.15 MiB `packages/assistant-ui/src/generated/*.ts` to git and stop embedding ~9 MiB renderer strings into Electron `main.cjs` V8 heap; serve static built assets from disk/ASAR with code-splitting (lazy chunks for Mermaid diagrams, 3D QR WebGPU/WebGL, Settings, Quick Ask, Card Popout); resolve `framer-motion` `devDependencies` misdeclaration.
   - Split `apps/desktop/src/acceptance/` (10,547 LOC + 12 `WANEX_DESKTOP_PROOF_*` env overrides) out of the production `apps/desktop/src/main.ts` bundle.
3. **Host & UI read-path N+1 elimination & dead-layer removal**:
   - Batch/memoize `readSessionTranscript`, `readTeamConversation`, `selectTeamConversation`, `listSchedules`, and `runtimeContextResolver` (cutting 180–250+ RPC pages to single-digit batched reads).
   - Remove dead 469-LOC `snapshot.view.actions` (`packages/assistant-ui/src/application/view/actions.ts`) and unused parallel `apps/assistant/src/backend/{port,router}` (1,788 LOC).
   - Fix `packages/runtime` agent-loop amplification (`recoveryCheckpoint` lazy message fetch, deduplicated `getResource`/`tool_result` digest/image re-hash, parallel `runToolBatch` preparation).

---

### Wave 4 (Phase 2114) — Structural Decomposition, Residual Over-Defense & Code Elegance

Target: Break apart monolithic god-files, collapse structural duplication, trim remaining redundant validation/cloning, and restore human-readable formatting across compressed single-line files.

1. **Monolith decomposition & architecture cleanup**:
   - Split `apps/assistant-host/src/channels/manager.ts` (2,943 LOC) into per-platform adapters + shared single-flight token cache; partition `channels/store.ts` keys per `channelId`.
   - Compose `apps/assistant-host/src/web-host/mobile-access.ts` over `router.ts` instead of duplicating 410 LOC of routes.
   - Decompose `packages/assistant-ui/src/ui/shell/app.tsx` (2,882 LOC), `channels.tsx` (1,440 LOC), `timeline.tsx` (1,366 LOC), `apps/desktop/src/renderer/workbench/files.tsx` (1,287 LOC), `apps/desktop/src/main.ts` (1,327 LOC), `native-supervisor.ts` (1,171 LOC), and `workspace_child.rs` (1,343 LOC).
   - Consolidate 7-way Surface command definitions (`apps/assistant/src/surface/`) toward a single declarative registry, mark `createInProcessSurfaceClientTransport` prevalidated, and extract `agent-host.ts` runtime client out of Layer 1 `@wanex/protocol`.
2. **Residual over-defense & duplication cleanup**:
   - Remove redundant non-security client/UI/preload DTO re-validation (keeping all secret-redaction, URL/origin, and Main-side IPC guards intact), redundant `JSON.parse(JSON.stringify)`/`structuredClone` clones, per-tool `new Ajv()` instances in `ToolRegistry`, and locale-dependent digest serializers (`context/memory/digest.ts`, `team/agent-context.ts`, `app/provider-models.ts`).
   - Deduplicate voice settings cards, audio provider HTTP helpers, sandbox iframe bridges (`html-artifact.ts` / `mcp-app.ts`), TUI overlay stack, CLI per-subcommand option parsing, and 5× `floating-menu.module.css` `composes:`.
   - Reformat compressed 400–1,272-char single-line files (`workspace/access.ts`, `workspace/*tools.ts`, `settings/mcp.tsx`, `skills.tsx`, `operation-details.ts`, etc.) into clean, auditable TypeScript.

---

## 4. Verification Contract (Per Wave)

Every wave executes and verifies autonomously before advancing:
- Full workspace `pnpm check` (oxlint + all TypeScript targets) and `pnpm verify --suite audits`
- Rust `cargo fmt -- --check` and `cargo clippy --all-targets -- -D warnings` (whenever Rust changes) + `cargo test -p wanex-system-service`
- Browser bundle rebuild (`pnpm --filter @wanex/assistant-ui build:browser`) whenever UI/surface bundled files change
- All affected Vitest suites + new regression tests proving every fix
- `git diff --check`, push to `origin/main`, and verify **10/10** remote GitHub Actions CI green
- Complete implementation log recorded under `/Users/asuna/workspace/study/agent-runtime-kernel-design/implementation/`

---

## 5. Execution Record

| Wave | Phase | Status | Commit(s) | Remote CI (`init-center/wanex`) | Implementation Log |
| --- | --- | --- | --- | --- | --- |
| Wave 1 | Phase 2111 | Completed | `1b9705d8` | `#46139791397` (**10/10 PASS**) | `implementation/2111-wave1-active-bugs-leaks-and-boundaries.md` |
| Wave 2 | Phase 2112 | Completed | `da2710a4`, `1f06c87b` | `#46141672997` (**10/10 PASS**) | `implementation/2112-wave2-rust-sqlite-throughput-architecture.md` |
| Wave 3 | Phase 2113 | Completed | `39763c9e`, `1d347aa2` | `#46146819900` (**10/10 PASS**) | `implementation/2113-wave3-frontend-render-packaging-and-n1-fixes.md` |
| Wave 4 | Phase 2114 | Completed | `d85259b1` | `#46151472671` (**10/10 PASS**) | `implementation/2114-wave4-decomposition-and-code-elegance.md` |
