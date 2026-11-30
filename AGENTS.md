# AGENTS.md

This file defines the working rules for AI agents contributing to Wanex.

## Project

Wanex is an Agent Runtime Kernel project.

The implementation must proceed from the bottom of the architecture upward:

1. protocol
2. system service
3. storage client
4. session runtime
5. provider fidelity
6. minimal agent loop
7. CLI harness
8. tool/resource core
9. budget/scheduler
10. team conversation
11. plugin core
12. connector/channel contracts and optional control plane
13. upper applications

Do not pull upper-layer concerns into lower-layer packages.

## Current product work

The active implementation ledger is
[the Lunar settings redesign](docs/architecture/lunar-settings-implementation.md).
The approved HTML owns visual design; functional tests and screenshot counts do
not prove complete design fidelity. Keep exact empty, pending, failure, keyboard,
touch, reduced-motion and responsive states in acceptance.

- Ordinary user memory becomes reusable after explicit intent, confirmation, or
  prior opt-in for ordinary durable preferences. Groups opt in to user memory
  and never inherit an assistant's private memories. Copying a personal record
  into a group requires a separate confirmation of the exact record revision.
- A conversation folder is one Host-owned identity. Group association grants no
  filesystem authority. Folder Skills reuse bounded authorized discovery.
- Provider connections own multiple model endpoints. Global purposes choose
  endpoints; admitted Turns keep immutable bindings. Never silently fail over.
- One discriminated conversation selection owns session/group navigation. Do not
  restore parallel selected-session/group identifiers or raw renderer authority.
- Preserve exact request/source/revision/CAS, focus, draft, reader and visibility
  ownership through async refresh and exit motion. Never replay effects to verify UI.
- Workspace preview reads are observations; they must not publish aggregate
  snapshots or occupy the writer queue. Storage subprocess text uses streaming
  UTF-8 decoding; never decode independent Buffer chunks.
- Use headless/background acceptance by default. Do not interrupt active user work,
  launch foreground windows, mutate the user profile or make paid provider calls
  for fixture verification. Backend/native changes need a Desktop main restart;
  report this without stopping the user's running process.

Before changing an established boundary, read its architecture document and the
relevant retained route evidence. All previous detailed route records and their
acceptance limitations are preserved in
[implementation route history](docs/architecture/implementation-route-history.md).
History is not a backlog or authorization to replay a failed operation.

## Course-Correction Guardrail

Every phase from Phase 744 onward must pass this gate before code changes:

1. Name the shortest runtime/SDK user journey advanced by the phase.
2. List the existing owner and every package/public concept the change adds or
   removes.
3. Reject a new package unless publishing, security, dependency closure,
   lifecycle, or two independent real consumers require it.
4. Separate npm package identity, export entry points, and internal modules.
5. State resource ownership: constructed resources are owned; injected
   resources are borrowed; `stop()` and `dispose()` are distinct.
6. Freeze an executable external or production-boundary acceptance test before
   adding implementation detail.

At phase completion, repeat the gate with evidence from manifests, imports,
packlists, lifecycle tests, and consumer tests. If the phase mostly increases
Product App/UI/read-model surface, package count, compatibility code, or test
harness detail without shortening the runtime/provider/tool/SDK/distribution
main path, stop and replan before continuing.

Real-consumer evidence excludes Eval Harness, package-local tests, references,
skeletons, examples, and spikes. Those can verify behavior but cannot justify a
production package or preserve an otherwise unused capability. A public facade
must also be physically narrow: manifest dependency count, static bundle input
graph, eager imports, and packed closure matter in addition to root export
types. Test-only consumption and a narrow TypeScript barrel do not prove a
boundary is best practice.

Before freezing a cross-language schema, classify each command as core or an
explicit optional capability and name its retained owner. Do not encode an
accidental historical surface merely because both sides already implement it.
Optional storage capabilities must compose over one transport through narrow
ports; do not grow another inheritance-based mega client.

## Required Workflow

- Before or while performing each implementation step, update the implementation docs under:
  `/Users/asuna/workspace/study/agent-runtime-kernel-design/implementation`
- Best-practice corrections are allowed during implementation, but they must go through roadmap change control first:
  - document why the old plan is insufficient;
  - document the new phase order;
  - document which phases are inserted, renamed, or shifted;
  - document unchanged boundaries and explicit non-goals;
  - only then continue implementation.
- Every step must record:
  - goal
  - changes made
  - design decisions
  - validation performed
  - whether the result is still best practice for the whole architecture
  - corrections needed if the result is not best practice
- Continue iterating autonomously until the current phase goal is genuinely complete.
- A phase is complete only when it is executable and all relevant tests/checks pass.
- For Rust changes, run `cargo fmt -- --check` and
  `cargo clippy --all-targets -- -D warnings` before the final full verification,
  along with affected TypeScript checks and focused tests. Freeze production
  code and tests for that final run; a correction requires fresh affected gates
  and a new complete run, not a combined claim from different source revisions.
- Phase completion must immediately trigger the next planning cycle in the same
  working turn:
  - review the current installed-product or shortest real-consumer journey from
    the evidence produced by the completed phase;
  - compare concrete candidate improvements and reject work without nearer
    user, runtime, SDK, provider, tool, or distribution value;
  - document and freeze the next phase with executable acceptance before making
    its code changes;
  - continue into that phase autonomously unless an owner/value decision or an
    external blocker makes correct progress impossible.
- Do not end a phase with an unspecified later review, wait for a routine
  `continue` instruction, or infer the next phase from an old backlog. The
  completion record and next-phase review/plan are one continuous workflow.
- Do not stop at scaffolding if the phase goal requires working behavior.
- Do not use shortcuts that bypass required behavior.
- Do not fake tests, skip assertions, or mark goals complete by weakening requirements.

## Best-Practice-First Policy (No Compatibility Debt)

Wanex is a pre-stable, workspace-stage kernel. There are no backward-compatibility
obligations to external consumers. Architectural correctness outranks preserving
existing code.

- Plan for the best-practice end state, not for compatibility with current code.
- When a design is found to violate best practice, replace it fully. Do not add
  compatibility shims, adapters, flags, or patches whose purpose is to keep a
  known-wrong design alive.
- Do not continue down a path already known to be wrong just to avoid rework.
  Sunk cost is not a reason to keep a bad design.
- Turning around is mandatory when best practice requires it, even when the cost
  is large: rewrites, deletions, reordered phases, or breaking existing internal
  APIs are all acceptable in service of the correct architecture.
- Prefer deleting and rebuilding a wrong abstraction over wrapping it.
- Knowingly accepted technical debt is a blocker to be resolved, not a shortcut
  to ship.

This policy is not a license for undisciplined churn. Every such reversal must
still go through the roadmap change control defined in Required Workflow:

- document why the old design violates best practice;
- document the corrected design and the new phase order;
- document what is being removed or replaced, and the unchanged boundaries and
  non-goals;
- only then carry out the rewrite.

The goal is a clean architecture with no compatibility cruft, reached through
explicit, auditable course corrections rather than silent patching.

## Anti-Over-Defense, Cross-Platform Parity & Debt Prevention

Every change must uphold these hard rules to prevent defensive bloat, copy-paste
accumulation, silent platform drift, and endless speculative refactoring:

- **Validate once at the true boundary; trust types internally**:
  - Enforce invariants once at real external, IPC, HTTP, storage, or OS
    boundaries using direct typed deserialization (`serde` in Rust, narrow
    boundary parsers in TypeScript).
  - Do not add redundant post-parse walks, multi-pass JSON round-trips, brittle
    `Object.keys(...).length` / `hasExactKeys` checks, blanket `catch {}` error
    erasure, or giant generated glue when direct typed code suffices.
  - Bound recursion depth, payload sizes, and streaming buffers explicitly, and
    use O(1)-amortized chunk buffers instead of O(N²) `Buffer.concat` or string
    `+=` accumulation in hot paths.
- **One owner; zero copy-paste stacks**:
  - Before adding a helper, process runner, dialog/state controller, credential
    cleanup flow, CSS token, or i18n string table, inspect existing owners and
    extend or extract once rather than duplicating logic for local convenience.
  - Never maintain parallel stacks for the same capability (for example,
    bundling a separate third-party PTY alongside the native system-service PTY)
    or pollute user repositories/workspaces with unnecessary lock/temp
    subdirectories when an OS handle-owned or workspace-wide exclusive lock
    suffices.
- **Cross-platform functional parity & capability honesty**:
  - Treat macOS, Linux, and Windows as first-class targets. Never hardcode
    silent degradation stubs (`supported = false`, macOS-only shortcuts/chrome,
    or platform-specific skips) just to get the local machine green.
  - OS-specific backends may differ internally, but must deliver equivalent user
    capability behind one shared contract. Any genuine OS limitation (such as
    lacking OS-enforced Windows network isolation) must be reported truthfully
    in capabilities and fail closed when that enforcement is explicitly
    required.
- **Stop-line against speculative audit churn**:
  - Separate blocking defects (P0/P1: security escapes, durability/data loss,
    broken user journeys, cross-platform capability gaps) from micro-polish or
    stylistic refactoring (P2/P3).
  - Once structural debt is closed, drive further work from real user journeys,
    observable bugs, or measured performance/bundle regressions — do not invent
    endless full-repo cleanup sweeps without clear user or runtime value.

## Dependency Policy

- Follow `docs/dependency-maintenance.md`: ordinary JS dependencies use compatible
  ranges, committed lockfiles and frozen CI installs. Review root/workspace
  outdated dependencies during dependency work and regular maintenance; exact
  toolchain/native pins are documented exceptions, not an excuse to defer updates.
- Use pnpm's default minimum release age (one day in pnpm 11).
  Age does not prove compatibility or schedule updates; urgent verified security
  fixes may use a reviewed, version-specific temporary exception.
- Remove transitive overrides when upstream ranges already admit the safe
  resolution. Reassess version-specific pruning on every owner upgrade; never
  broaden it blindly. Preserve security checks and review API/artifact diffs.
- Use recent stable dependency versions whenever practical.
- If the local toolchain is too old for current dependencies, update or select a compatible modern baseline explicitly and document the decision.
- Do not pin old versions unless there is a documented compatibility reason.
- Do not introduce large dependencies for small problems.

## Architecture Rules

- Runtime execution must not import gateway, plugin host, team conversation,
  desktop shell, React, or A2UI renderer code.
- Admitted session input is an inbox record, not model-visible history. Provider
  replay reads only canonical conversation entries in per-session sequence.
- Logical turn, scheduler job, physical attempt, provider invocation, and tool
  execution are distinct identities connected by exact durable references.
- A logical tool execution is identified by canonical assistant message plus
  tool call. Each physical tool invocation has its own fenced attempt; finish
  and retry transitions require the active session-turn lease. Runtime code
  must not choose durable recovery through an unfenced callback/action API.
- One scheduler/concurrency lease is the execution ownership source. Do not add
  another session lease or process-local lock that can disagree with it.
- An admitted turn has one immutable, secret-free execution binding. Mutable
  provider profiles, instructions, skills, tools, permissions, or environment
  must not silently change it.
- Route 20 implements explicit additional authorization as separate durable grants,
  not mutation of that binding. Each tool attempt must retain the effective
  authority evidence; revocation, scope, Host restrictions, and stale-owner
  fencing still apply. See implementation/1667-1674 and the later Route20
  installed acceptance records; do not recreate this as an unimplemented extension.
- Durable conversation resource parts store immutable identity, digest, size,
  kind, and media-type evidence only. They must never persist raw bytes or
  base64 payloads.
- Provider modalities are explicit and frozen per turn. Runtime must resolve
  resource bytes through bounded Storage reads, verify the final digest, and
  reject unsupported or changed content before provider dispatch.
- Running cancellation is a durable request followed by owner/recovery
  settlement. Do not publish terminal cancellation while effects may still be
  active or release the session to another turn early.
- Never automatically replay an attempt after partial provider output or an
  ambiguous non-idempotent side effect.
- SubAgents that use tools or need recovery run in separate durable child
  sessions/turns. They must not write the parent transcript directly; the
  parent merges durable delegation results at a safe boundary.
- Provider-specific wire and replay quirks must stay in
  `@wanex/runtime/provider` adapters.
- Runtime state must go through the storage/system-service boundary.
- Node.js, Electron renderer, plugins, and workers must not directly write runtime JSON state files.
- SQLite is the runtime source of truth.
- JSON/JSONL is allowed for manifest, user-editable config, import/export, and debug data, but not as the primary runtime state store.
- Gateway is optional control plane, not the default runtime entry.
- Plugin runtime must be lazy-loaded and must not be part of cold start.

## Testing Rules

- Add or update tests for meaningful behavior.
- Tests must exercise the real behavior required by the phase and assert the
  **actual physical/kernel effect**, not merely that an API returned `ok` (for
  example: assert `PRAGMA journal_mode == "wal"` rather than assuming a pragma
  ran; assert real OS sandbox denial, real PTY/process I/O, real Windows shim
  execution, and absence of stray lock/temp files in target workspaces).
- Never rely on mocks alone to claim cross-platform parity for filesystem,
  process supervision, OS sandbox, PTY, credentials, packaging, or desktop shell
  changes; verify affected paths across macOS, Linux (Ubuntu), and Windows CI
  release gates before claiming completion.
- If a test cannot run, document why and treat it as a blocker unless the phase explicitly excludes that area.
- Run all relevant checks before finishing a phase.

## Documentation Rule

Implementation logs are not optional.

If code changes and the implementation log does not explain the step, the work is incomplete.
