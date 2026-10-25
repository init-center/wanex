# Wanex

Wanex is an Agent Runtime Kernel project.

The name comes from "wane and wax": runtime state contracts and expands,
context is compressed and restored, tasks fan out and converge, and
long-running agent work moves between active execution and durable recovery.

Development and distribution use the [unified Vite+ toolchain](docs/architecture/build-toolchain.md).

## Current Scope

Wanex is now a workspace-stage runtime kernel with:

- Rust `system-service` backed by SQLite;
- TypeScript protocol and storage client;
- durable session, event, scheduler, worker, and agent runtimes;
- model endpoints and protocol-fidelity adapters;
- context and memory compaction foundations;
- workspace task, changeset, proposal, apply, git, and isolation runtimes;
- delegation graph and runtime foundations;
- team conversation orchestration;
- plugin manifest, install, trust, permission, and action execution runtime;
- connector/channel runtime contracts and reference adapters;
- resource/media and A2UI projection contracts;
- app-facing runtime composition;
- public Runtime/App facades, a concrete desktop Assistant, local application
  Web/TUI hosts, and a regression harness.

The Kernel is not coupled to Electron, a gateway-first daemon, a UI renderer,
a marketplace, or a concrete channel SDK bundle. The workspace includes one
private Electron leaf that packages the concrete desktop Assistant.

## App Entry Points

For product-neutral agent execution, use one runtime entry:

- Default agent runtime: `@wanex/runtime`. It owns configured storage,
  provider initialization, foreground or background worker lifecycle, and
  final disposal.

For a trusted upper application backend, use one app entry:

- Default upper-product backend: `@wanex/app`. A trusted desktop main
  process, web service, or CLI owner runs agent work or calls safe commands and
  exposes its own IPC/API/UI surface above them.

Optional capabilities are explicit:

- Add capability packages such as plugin, connector, team conversation, or
  workspace runtime only when the product selects that capability.
- Advanced subpaths such as `@wanex/runtime/host`,
  `@wanex/runtime/context`, `@wanex/runtime/provider`, and
  `@wanex/runtime/jobs` are explicit integration
  entries for trusted hosts that deliberately own those subsystem lifecycles.
  They are not the default application integration path.
- Custom provider adapters and normalized streaming observation use
  `@wanex/runtime/provider`; applications never parse provider SSE.
- Advanced trusted hosts that deliberately own storage bootstrap use the
  explicit `@wanex/runtime/bootstrap` subpath.
- Assistant regression entry: `@wanex/eval-harness`.

`@wanex/assistant` is the first concrete upper app backend shell. It consumes
the typed `@wanex/app` contract, owns its command catalog and selected
session/layout/mode/preference state, and exposes an Assistant-owned command
adapter and surface client without selecting
plugin runtime, connector runtime, runtime-composition, runtime-host, or raw
storage as default app dependencies.

`@wanex/assistant-plugin-host` is the explicit hot application entry for
plugin-backed commands. It shares one injected store across submission, worker
execution, and activity reads, exposes an Assistant creation binding, and owns
explicit worker start/stop lifecycle without creating a second Assistant Shell.
Its optional trusted management handle couples native local-package selection,
one-shot review, exact install-state CAS, immutable materialization, and catalog
refresh without exposing paths to a renderer. Default application/Web/TUI
packages do not depend on it.

`@wanex/tui` is an optional leaf terminal surface over application.
It consumes `@wanex/assistant/surface` and projects application state
into Pi full-screen and injected line-session presentation without becoming
part of the default application closure. Assistant's dynamic command catalog is
its only generic command authority.

`@wanex/assistant-ui` is the shared browser-safe Assistant UI capability.
Its [reading and composer interface](docs/architecture/assistant-reading-and-composer.md)
includes the compact desktop rail, capability-aware add menu, safe rich Markdown,
authorized image viewing, long-conversation navigation and optional real turn
statistics. Missing telemetry is not replaced by demonstration values.
Its [bilingual interface](docs/architecture/internationalization.md) supports
English, Simplified Chinese and system language through Settings > Appearance >
Language, including Desktop-owned menus and dialogs. TUI offers F9 or the line
command `language system|en|zh-CN`; CLI human output supports `--language`.
Language changes preserve execution and reading state; user/model content,
technical diagnostics and machine JSON remain unchanged.
Its [model configuration](docs/architecture/model-configuration.md) offers a
single model dropdown with search inside its popup, using bundled/cached catalogs or an explicit provider
model-list request. Manual IDs are an advanced fallback; discovery never saves
credentials, changes defaults or sends an inference request.
Assistant Host owns its thin Node host as the
`@wanex/assistant-host/web-host`
subpath. Together they expose application through a renderer-neutral request
envelope, not a gateway or framework runtime.

`@wanex/assistant-host` is the direct local Assistant application entry.
A trusted local backend uses it to open local profile/store storage, create the
Assistant application, attach Assistant Web, and serve the thin Node host while keeping
renderers away from store paths, service binary paths, secrets, and raw storage
clients. Its trusted host handle exposes narrow `settings` and
`modelEndpoints` facades so desktop, CLI, and local backend code do not need
to mutate storage or provider config directly. Use `readSnapshot()` for a safe
startup/status read model.

`@wanex/assistant-host/desktop-host` is the framework-free trusted desktop
main-process subpath over Assistant Host. It starts the local Assistant
lifecycle, exposes a safe request envelope for snapshots, Web application
requests, and redacted model-endpoint reads/switching, and closes resources
without depending on Electron, Tauri, or a packaged desktop runtime.

`@wanex/desktop` is the actual private Electron platform product. It owns
one secure BrowserWindow, starts Assistant Host on an ephemeral loopback origin,
loads the real Assistant Web UI, and closes the Host and System Service before
exit. It ships one ASAR plus explicit System Service and keyring artifacts;
there is no application `node_modules`, generic IPC bridge, Gateway, or restart
supervisor. A narrow preload exposes validated Assistant and connection
operations; renderer Node integration stays disabled with context isolation
and sandboxing enabled.

To start the real persistent Desktop directly from the repository:

```bash
pnpm start:desktop
```

This command builds the host System Service and Desktop artifacts, then opens
the normal Provider onboarding and Assistant lifecycle. It does not use the
isolated fake endpoint or receipt behavior reserved for packaged proof.

If an older internal Store is rejected as incompatible, preserve it and start a
separate profile instead of deleting or migrating it:

```bash
WANEX_DESKTOP_PROFILE_ID=preview-fresh pnpm start:desktop
```

Reuse that profile name on later launches to keep its conversations. A fresh
profile needs its own configuration; changing the name does not upgrade old data.
In PowerShell, set `$env:WANEX_DESKTOP_PROFILE_ID = "preview-fresh"` before
running `pnpm start:desktop`.

To package and prove Desktop on the current host:

```bash
pnpm stage:native -- --target darwin-arm64
pnpm proof:desktop
```

The proof drives five isolated lifecycle samples and separate same-profile
relaunch journeys through the visible Assistant DOM. The relaunch journeys
prove credential-free conversation continuity, attachment picker/paste/drop
input, ordinary composer-driven image generation through `image_generate`,
trusted Resource preview, explicit Plan review and approval followed by
same-Session execution, bounded Goal auto-continuation with independent
verification, cancellation after transient output followed by fresh
same-Session regeneration, one explicit queue-after-current follow-up that
preserves and completes its parent before promoting a fresh child operation,
one tool-free Side Query that remains outside canonical history while its
parent continues normally,
exact Provider cleanup, and a final unconfigured reopen. It
preserves a screenshot under
`target/distribution/desktop` and verifies complete process cleanup.

To try Assistant Host after building the system-service binary:

```bash
cargo build -p wanex-system-service
pnpm --filter @wanex/assistant-host start -- \
  --profile-root ./.wanex-assistant \
  --profile-id default \
  --model-endpoint-id local \
  --provider-model-id local-model
```

The root demo aliases delegate to `@wanex/assistant-host` for seeded/blank
Web application behavior:

```bash
pnpm demo:assistant-web:blank
```

Use `pnpm demo:assistant-web:seeded` for a pre-populated session or
`pnpm demo:assistant-web -- --open` to open the system browser. The local
browser receives progress through an authenticated event stream and performs
canonical reconciliation after invalidation or uncertainty.

The optional TUI surface also has root demo aliases that run with a
temporary store and clean up after exit:

```bash
pnpm demo:tui
pnpm demo:tui:json
pnpm demo:tui:interactive
pnpm demo:tui:fullscreen
```

The `fullscreen` alias starts the Pi-powered interactive Assistant TUI. Use
`Ctrl+Q` to exit. The `interactive` alias remains the injected line-oriented
surface for automation and simple terminal consumers.

For a bounded low-thermal Assistant Host path check, run:

```bash
pnpm --silent smoke:assistant-host
```

The smoke command starts Assistant Host with a temporary profile root outside
the workspace, verifies the local Web document, layout action, workbench start
action, and product privacy boundary, prints one JSON result to stdout, closes
the host, and exits. Use the `--silent` pnpm form when stdout must be directly
parseable as JSON. Extra CLI flags can be appended after the script name when
you need to override details such as `--port` or `--service-bin`.

To check the user-visible provider feedback contract across Web and TUI without
running the full eval suite:

```bash
pnpm smoke:assistant-feedback
```

This focused smoke reuses the application feedback matrix eval scenario. It
proves that a missing provider key is shown as blocked in Web and TUI, then a
trusted host setup activates a ready provider and the same Web/TUI paths
complete without exposing secrets or host-only paths.

Concrete application hosts under `apps/` are leaf products, not implementation
dependencies for another product. Packed external-consumer fixtures validate
ordinary SDK adoption. Eval Harness validates release contracts and
deterministic fixtures; owner tests retain subsystem behavior.

See [Public Contracts](docs/architecture/public-contracts.md) for the current
package tiers and dependency direction. See
[Package Structure Rules](docs/architecture/package-structure.md) for package
boundary and large-file audit guidance. See
[App Integration Guide](docs/architecture/app-integration-guide.md) for concrete
bootstrap and runtime recipes. See
[Release / CI Contract](docs/architecture/release-ci-contract.md) for the
required verification gate.

## Repository Layout

```text
apps/
  cli/
  assistant/
  assistant-plugin-host/
  desktop/
  assistant-host/
  tui/
crates/
  system-service/
packages/
  assistant-ui/
  protocol/
  storage/
  runtime/
  app/
  eval-harness/
  ...explicit optional capabilities
docs/
  architecture/
  specs/
```

## Architecture Rules

Runtime state must go through the storage/system-service boundary instead of ad
hoc JSON file writes.

SQLite is the runtime source of truth. JSON/JSONL is allowed for manifests,
debug data, import/export, and user-editable non-concurrent config, but not for
primary concurrent runtime state.

Kernel packages must not depend on platform apps, UI renderers, concrete channel
SDKs, Electron, React, or gateway-only lifecycle code.

Gateway/control-plane behavior is optional. Wanex should remain usable through
explicit app runtime construction without a hidden restart-sensitive daemon.

## Validation

Wanex uses a current Node.js baseline. The repository requires `>=26` in
`package.json` and intentionally does not pin a Node patch version with
`.node-version`; local development and CI should use a recent Node release on
or above that floor. The workspace pins the exact pnpm version via
`packageManager` and supports native `pnpm` `>=11 <12` through `engines.pnpm`.
Corepack is not a runtime dependency, but when used it must resolve the
project-pinned pnpm version. Generated first-RC packages separately target and
declare Node `>=24`, with packed consumer evidence on Node 24 LTS and Node 26
Current.

The required release gate is:

```bash
pnpm verify
```

`pnpm verify` is a full workspace gate. It can be CPU-intensive because it runs
workspace checks, tests, Rust checks, audits, and eval smoke scenarios. For
normal local iteration, run focused package checks first and reserve the full
gate for deliberate release or CI validation.

The same gate has two explicit suites for local diagnosis:

```bash
pnpm verify --suite source
pnpm verify --suite artifacts
```

`source` runs all workspace audits, type checks, package tests, Rust checks and
Eval scenarios. It includes real component integration and bundle policy tests;
it is not a unit-only or instant check. `artifacts` runs the packaged Server
workspace scenario, SDK release/consumer proofs, installed TUI and SDK
determinism. Both run sequentially in the default `pnpm verify`; a partial suite
does not constitute full verification. Target-platform Desktop/native/Server
acceptance remains in the existing distribution workflows and preflight.

Desktop package tests use the normal workspace runner. Its installed Server
scenario has a separate, self-contained preparation and invocation:

```bash
pnpm --filter @wanex/desktop test:installed
```

This builds current debug/release binaries and audits the Server artifact before
the original 120-second business scenario. It is mandatory in full verification
and the existing Desktop platform workflows. See
[testing ownership](docs/testing.md) for coverage and execution boundaries.

Workspace package tests build the Rust `wanex-system-service` binary once before
running package-local Vitest suites. Direct package tests remain self-contained:
when you run a single package's `test` script, that package prepares the
system-service binary for itself.

Before running the full gate, inspect local toolchain readiness with:

```bash
pnpm doctor:toolchain
```

If `pnpm` is missing or outside the supported major version, bootstrap a single
command with npm:

```bash
npm exec --yes --package=pnpm@latest-11 -- pnpm verify
```

For local debugging, the individual checks are:

```bash
pnpm check
pnpm test
cargo fmt -- --check
cargo test
cargo clippy --all-targets -- -D warnings
pnpm security:js
pnpm security:rust
```

The two security commands perform complete JavaScript and Rust advisory scans
without ignore lists. They run once in the Linux release lane rather than once
per native target.

## Compiled SDK

Workspace manifests stay private and source-first for local development. SDK
artifacts are generated separately under `target/sdk`, so workspace checks and
tests never require a prior emitting build.

Build compiled ESM and rolled declarations for the four-package first-RC
closure (`@wanex/runtime`, `@wanex/app`, `@wanex/storage`, and
`@wanex/extension`):

```bash
pnpm build:sdk
```

Produce and validate deterministic tarballs, API reports, package resolver
contracts, and a temporary external npm consumer:

```bash
pnpm release:sdk
pnpm proof:sdk-consumers
pnpm audit:sdk-determinism
```

The generated packages expose 31 explicit entries, contain no TypeScript
source, workspace ranges, internal `@wanex/protocol` dependency, or
`@wanex/storage/testing` export, and require no `tsx` loader. They are ESM-only,
target Node 24 where Node APIs are owned, and declare `UNLICENSED` until a
repository license is selected. Connector, MCP, Plugin, Storage Control Plane,
Team, and Workspace remain source-preview capabilities and are not generated
or published by this first-RC pipeline.

Generated `@wanex/runtime` declares exact optional dependencies on four
target-restricted System Service packages. Create one from an already staged
native artifact:

```bash
pnpm stage:native -- --target darwin-arm64
pnpm release:native -- --target darwin-arm64
```

These are generated artifacts rather than source workspace packages. Each
contains one verified executable and the existing native manifest, with no JS
dependency tree, postinstall, downloader, or bundled `node_modules`.

`proof:sdk-consumers` installs four independent projects from a temporary
loopback npm registry and executes minimal Runtime, trusted App, provider/tool,
and local Storage journeys. Runtime/App resolve the matching installed native
package without an explicit path or environment override. Its machine-readable
receipt is written to
`target/external-consumers/report.json`.

For focused iteration, prefer package-local checks first, then run
`pnpm audit:structure`:

```bash
pnpm --filter @wanex/assistant-host check
pnpm --filter @wanex/assistant-host test -- web-host
pnpm audit:structure
```

To inspect package and file-structure health:

```bash
pnpm audit:structure
```
