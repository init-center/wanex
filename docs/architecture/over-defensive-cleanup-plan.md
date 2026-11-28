# Over-Defensive Programming Cleanup Plan

## 1. Context & Objective

Across early kernel, host, desktop, UI, and distribution phases, parts of Wanex accumulated heavy over-defensive patterns: redundant validation/hashing/cloning across already-trusted internal boundaries, strict closed-world checks that break upgrades or valid real-world inputs, silent error swallowing or CAS drop-outs, overlapping audit/receipt scripts, and duplicated runtime guards inside statically typed TypeScript flows.

Under the repository's **Best-Practice-First Policy** (`AGENTS.md`), this plan systematically removes redundant ceremony and fixes real bugs caused by over-defensiveness, **without weakening any genuine security, isolation, fencing, or data-integrity boundary**.

---

## 2. Genuine Security & Correctness Invariants (Preserved)

The following boundaries are **explicitly preserved** across all phases and must never be weakened:

| Boundary | Preserved Invariant |
| --- | --- |
| Execution & FS Isolation | OS sandbox enforcement (`sandbox-exec`/Seatbelt), `..` / absolute path / symlink escape rejection, NUL byte rejection, and per-root effect authorization |
| Durable Fencing & Storage | SQLite single source of truth, active session-turn lease fencing, CAS preconditions, streaming UTF-8 decoding across subprocess chunks, `STORAGE_RPC_SCHEMA_SHA256` verification |
| Secret Hygiene | Secrets never persisted in SQLite, snapshots, logs, or UI read models; credential redaction on command output/preview |
| Multimodal Resource Integrity | Final SHA-256 verification before provider dispatch; immutable resource references (no raw bytes/base64 persisted in conversation parts) |
| Electron Process Security | `sandbox: true`, `contextIsolation: true`, `nodeIntegration: false`, `webSecurity: true`, Main-side IPC input validation, `shell.openExternal` URL-scheme allowlist, Workbench browser blocking loopback/`appOrigin`, main document `style-src 'self'` |
| Structural Enforcement | AST-based `scripts/audit/execution-boundary-policy.mjs` and `scripts/toolchain/renderer-boundary.test.mjs` |

---

## 3. Phased Remediation Roadmap

### Phase 2107 (P0) — Correctness Bugs, Silent Truncation/Swallowing & Hot-Path Multipliers

Target: Eliminate real correctness bugs, silent data loss/truncation, error swallowing, and worst-case redundant hashing/cloning/I/O multipliers on runtime, storage, workspace, and assistant-host hot paths.

| # | Area | Problem | Planned Fix |
| --- | --- | --- | --- |
| P0.1 | `packages/runtime/src/execution/policy.ts` | `normalizeExecutionPolicy` sorts `filesystem.roots` via locale-sensitive `localeCompare`, conflicting with UTF-16 codepoint validation (`previousRoot >= root.id`) in `environment-binding.ts` and `codec-execution-environment.ts` (crashes on mixed-case root IDs such as `["root-a", "root-B"]`). | Sort `roots` using deterministic UTF-16 codepoint order (`a < b ? -1 : a > b ? 1 : 0`) and add regression test through `createExecutionEnvironmentBinding`. |
| P0.2 | `packages/runtime/src/execution/turn-binding.ts`, `packages/runtime/src/provider/model-endpoint.ts`, `packages/runtime/src/execution/native-environment.ts` | `providerForTurnBinding` re-validates endpoint, digest, capability routes, and completion limits after `assertTurnExecutionBindingValid` already did (up to 7× `normalizeModelEndpoint` + 5× SHA-256 per turn); `writeModelEndpoint` runs a 3× normalize/serialize round-trip; `resolveBinding` normalizes `policy` right before `createExecutionEnvironmentBinding` does it again. | Validate/normalize once per operation via internal already-normalized helpers; reuse validated `ModelEndpoint` in `providerForTurnBinding`; remove duplicate `normalizeExecutionPolicy` call in `NativeExecutionEnvironment.resolveBinding`. |
| P0.3 | `packages/storage/src/codec-common.ts` | `toRpcJsonValue` recursively deep-clones `JsonValue` across 81 callsites right before `JSON.stringify` in transports that never mutate request payloads. | Replace recursive clone with zero-copy type cast (`value as StorageRpcJsonValue`). |
| P0.4 | `packages/workspace/src/path-policy.ts` | `normalizeWorkspaceRelativePath` rejects benign relative paths like `./app.ts` and `src//app.ts` as `"workspace path escapes root"`. | Collapse `.` and empty interior segments safely while strictly rejecting `..`, `\0`, absolute/UNC/drive paths, and empty-after-normalization paths (`.` / `./`); `changesets/validate.ts` still enforces strict canonical form via `normalizeWorkspaceRelativePath(path) !== path`. |
| P0.5 | `apps/assistant-host/src/operation-presentation.ts`, `operation-details.ts`, `workspace/controller.ts`, `workspace/review.ts`, `workspace/observations.ts` | Read-only UI projections read `ToolExecutionRecord` twice, SHA-256 hash immutable records up to 4×, call `assertWorkspaceReads`/`assertAuthority` 2–4× per render, self-validate constructed `OperationDetailReadModel`, and swallow explicit error messages inside blanket `catch`. | Read once, verify workspace authority once cleanly (removing duplicate `assertAuthority` loops in `controller.ts:assertDetailReads`, duplicate `assertGeneration` after `loadGeneration` in `review.ts`/`observations.ts`, and redundant 2nd storage read / 4× record SHA-256 in `operation-presentation.ts` and `operation-details.ts`), remove self-validation of newly constructed `result`, and track byte budgets incrementally instead of O(n²) `JSON.stringify` loops. |
| P0.6 | `apps/assistant-host/src/operation-detail-projection.ts` | `commandPreview` greedy regex (`--.*token` / `--.*secret`) corrupts benign CLI arguments like `--max-tokens 100` or `--secret-scan src/app.ts`; `stdout`/`stderr` are redacted 3×; change-plan byte budgets run O(n²) `JSON.stringify` inside loops. | Narrow secret-flag matching to actual credential-bearing flags, redact stdout/stderr once, track byte budgets incrementally, and add regression tests. |
| P0.7 | `apps/assistant-host/src/skills/library.ts` | `personalSnapshot` re-reads `SKILL.md` from disk right after `readPackage` already read all files; `detail()` runs full `readInventory()` twice even for personal/shared skills. | Reuse the already-read `SKILL.md` buffer from `artifactFiles` in `personalSnapshot`; in `detail()`, skip the 2nd full inventory scan for non-folder skills and scope folder revocation re-check to the single target folder. |
| P0.8 | `apps/assistant-host/src/provider/catalog/validator.ts`, `workspace/access.ts`, `workspace/review.ts` | Artificial tight caps cause real failures/truncation: `MAX_MODELS_PER_PROVIDER = 512` (OpenRouter exceeds 512 and aborts entire refresh), `listRequests`/`listGrants` cap storage fetch at 200 *before* session/state filtering, `workspace/review.ts` silently drops files/cards at `MAX_FILES = 16` / `MAX_TOOL_CALLS = 64`; `decideRequest` makes an unnecessary extra `requireGrant` RPC when the newly created grant is already in `result.entries`. | Raise `MAX_MODELS_PER_PROVIDER` to `4096`; paginate `listConfigEntries` via `afterKey` in `workspace/access.ts` so filtering never misses active grants behind >200 historical records and reuse `result.entries` in `decideRequest`; raise `workspace/review.ts` caps cleanly within downstream schema limits. |
| P0.9 | `apps/assistant-host/src/channels/store.ts` | 7 CAS mutation methods (`saveRoute`, `deleteRoute`, `setPeerAssistant`, `deleteRoutesForChannel`, `updateCursor`, `deleteSchedulePushesForChannel`, `recordScheduleTurnDelivery`) silently return `undefined` on retry exhaustion instead of throwing like `mutateRecords` and `setSchedulePushBinding`. | Throw explicit conflict errors on CAS retry exhaustion across all mutation methods and add regression tests. |
| P0.10 | `apps/assistant-host/src/state/storage.ts` | `persistedStateFromJson` rejects unknown fields on `state`/`ui` and throws on out-of-range/unknown preference values, risking startup failure across app upgrades/downgrades. | Keep the explicit rejection of removed parallel selection identifiers (`selectedSessionId`, `selectedGroupId`) and malformed core structures (`layout`, `mode`, `selection`, `trackedConversationOperations`, `conversationAttachmentDrafts`), while ignoring harmless unknown future keys on `state`/`ui` and clamping/defaulting unknown optional presentation preferences gracefully where safe (or preserving explicit contracts where tested). |

---

### Phase 2108 (P1) — Audit/Governance Consolidation, Receipt Ceremony & Electron IPC Cleanup

Target: Cut ~4,500+ LOC of overlapping scripts, fragile string-regex policy tests, redundant ZIP/SDK hashing/building, and inverted Electron IPC validators while keeping real boundary security stronger and clearer.

1. **Collapse overlapping `scripts/audit-*.mjs` (~1,500+ LOC)**:
   - Remove `audit-distribution.mjs`, `audit-distribution-graph.mjs` (subsumed by `audit-distribution-footprint.mjs`), empty `scripts/audit/public-contracts/root-export-policy.mjs`, and orphaned `audit-runtime-consolidation*`.
   - Remove prose-matching checks in `audit-public-contracts.mjs`, `"product app"` comment ban in `audit-structure.mjs`, and `.DS_Store`/`.log` failures in `generated-artifact-policy.mjs`.
   - Extract shared `scripts/audit/workspace-manifests.mjs` to eliminate 6× duplicated `findPackageJsons` and 3× `formatBytes`.
2. **De-ceremonialize Desktop packaging, receipts & `packaging-policy.test.mjs` (~2,500+ LOC)**:
   - Replace fragile YAML/source-text regex assertions in `packaging-policy.test.mjs` and `distribute.test.mjs` with semantic/behavioral invariants.
   - Replace hardcoded `exactAsarEntryCount: 3` / `exactNativeFileCount: 2` / `exactCredentialFileCount: 2` across 6 files with semantic checks (required files present, no forbidden files).
   - Hash Electron ZIP once instead of 4×; remove redundant `auditPackagedDesktop`/`hashImmutableResources` passes in `proof.mjs`; simplify `desktop-distribution-receipt.mjs` + `audit-host-distribution.mjs` double assertions; reuse `release:sdk` first build in `audit-sdk-determinism.mjs` (2× instead of 3× per `verify`).
3. **Fix Electron IPC trust direction & unify Main sender guards (~700+ LOC)**:
   - Remove Main→Preload response runtime validators from `apps/desktop/src/preload.ts` and `apps/desktop/src/assistant/bridge.ts` (Main is the higher-privilege trust anchor; keep `contextBridge.exposeInMainWorld` and Main-side input validation).
   - Unify 8 inconsistent Main IPC sender guards into one shared helper checking `sender === webContents && senderFrame === mainFrame`.
   - Deduplicate search/usage validation between `apps/desktop/src/assistant/ipc.ts` and `packages/assistant-ui/src/application/request.ts`.

---

### Phase 2109 (P2) — Static Type Restoration, Helper Deduplication & Storage Codec Thinning

Target: Remove redundant type-erasing runtime guards, duplicated utility implementations, and bloated storage codec layers.

1. **Restore static typing in `packages/assistant-ui/src/application/actions/dispatch.ts`**:
   - Replace `SurfaceEnvelopeLike` (`{ value?: unknown }`) with typed discriminated union results, eliminating ~450 LOC of defensive re-parsing in `actions/guards.ts`, `transition.ts`, `schedule/projection.ts`, and `workspace-change/projection.ts`.
2. **Cross-package helper deduplication**:
   - Unify 15+ copies of `canonicalJson`/`digestJson` into `@wanex/protocol` with consistent UTF-16 codepoint key ordering.
   - Consolidate repeated `isRecord` helpers and 5 duplicated browser resource fetch+SHA-256 flows (`a2ui-card`, `html-artifact-card`, `mcp-app-card`, `resources/text`, `image-download`).
   - Replace 6× DOM `<span>` probe mutations in `sandbox-theme.ts` with direct CSS property reads.
3. **Thin `packages/storage/src/codec-*.ts` (~11.6k LOC)**:
   - Reduce codecs to thin snake_case↔camelCase wire mappers over the `STORAGE_RPC_SCHEMA_SHA256`-verified Rust RPC boundary, keeping domain validation and digest verification once at write/admission boundaries. *(Enums thinned in Phase 2109; record decoders and zero-copy `toRpcJsonValueFromUnknown` completed in Phase 2110.)*
4. **Low-severity cleanups**:
   - Replace `Buffer.from(text).toString("utf8") !== text` (`packages/workspace/src/changesets/validate.ts`) and manual surrogate loops (`packages/runtime/src/resources/document-extraction.ts`) with native `String.prototype.isWellFormed()` / `toWellFormed()`.
   - Relax overly strict closed-world `only(...)` DTO checks in `capability-validation.ts` and `attachment-transport.ts`, and remove unkeyed checksums / canonical round-trip re-encoding on non-authorizing cursors/refs.

---

### Phase 2110 (P2 Completion & Hot-Path Follow-Up) — Storage Record Codec Thinning, Zero-Copy Request Validation & Surface Double-Validation Removal

Target: Complete P2.3 across the remaining `packages/storage/src/codec-*.ts` record decoders, remove redundant deep cloning in `toRpcJsonValueFromUnknown`, eliminate double full-tree Surface response validation and in-process envelope round-trips, and clean up remaining `stableJson`/clone/HTTP duplicates.

1. **Storage codec record thinning & zero-copy `toRpcJsonValueFromUnknown` (`packages/storage/src/`)**:
   - Validate unknown RPC JSON payloads in-place without cloning arrays/objects while keeping identical finite-number, plain-prototype, and JSON-type errors.
   - Introduce typed `rpcRecord` wire-decoding helper in `codec-common.ts` and thin the repetitive `fromRpc*` record decoders while preserving every cryptographic digest check, exact-key evidence check, checkpoint redaction contract, and domain invariant.
2. **Surface transport/client double-validation removal (`apps/assistant/src/surface/`, `packages/assistant-ui/src/application/host.ts`)**:
   - Mark `createMessageSurfaceClientTransport` as pre-validated via internal `WeakSet` so `createSurfaceClient` validates responses/events once instead of twice, while continuing to validate unverified custom transports.
   - Use `createInProcessSurfaceClientTransport` directly inside `createHostSurfaceClient` when `observeRequest` is not supplied.
3. **Remaining canonical JSON, locale-sort, redundant clone & HTTP helper cleanups**:
   - Unify remaining `stableJson`/`canonical` helpers in `apps/assistant/src/conversation/recovery.ts`, `apps/assistant-plugin-host/src/management/revision.ts`, `apps/assistant-plugin-host/src/catalog-builder.ts`, and `packages/app/src/workflows/plan/conversation.ts` onto `@wanex/protocol`'s `canonicalJson`; fix `localeCompare` in `packages/runtime/src/execution/core/runner-context.ts`; remove double serialize+parse in `apps/assistant-host/src/workspace/context.ts`; deduplicate 4 audio-config fetch methods in `packages/assistant-ui/src/client/http-client.ts`.

---

## 4. Verification Contract

Every phase must pass before moving to the next phase:

- `pnpm check` (full workspace TypeScript typecheck)
- Targeted & affected Vitest suites + `pnpm audit:public-contracts` + `pnpm audit:workspace-hygiene`
- `pnpm exec vp check` and `git diff --check`
- Remote GitHub Actions daily CI (`10/10` green on `origin/main`)
- Full implementation log recorded under `/Users/asuna/workspace/study/agent-runtime-kernel-design/implementation/`
