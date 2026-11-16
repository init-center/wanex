# Conversation navigation

Conversation selection is a user intent, not a queue of work to execute. Each
Client keeps its in-flight selection and only the newest waiting selection.
Superseded responses cannot publish an intermediate selection. The sidebar marks
the requested destination immediately; normal actions and uploads wait for
canonical readback. A replaced Client never inherits queued actions.

Previously visited ordinary conversations can render from a bounded,
Client-owned memory cache while selection is validated. These are reading previews,
not authority. Their original event cursor is retained; current appearance,
language preferences and navigation indexes are preserved. Failed validation
restores the canonical view. Team selection uses canonical readback because its
member activity has independent readers. Profiles and generations keep their
existing isolation and draft ownership.

## Content before enrichment

Canonical conversation reads request bounded transcript content, current
operation state and a cheap persisted statistics summary, without session-wide
statistics scans or tool/file presentation.
The current operation still includes its assistant identity and delegated child
task progress: these are conversation content, not optional decoration.
Its current-turn tool records are reused instead of querying them again for
terminal state. The default full operation read retains its previous behavior.

After the canonical content commits, `useConversationDetails` schedules an
optional targeted read. `application/conversation/reader.ts` reads enriched history
and operation statistics, reusing existing tracking reconciliation. It does not
select a conversation, publish a Surface snapshot, or advance its event cursor.
Desktop IPC checks the active renderer and Client generation before and after the
read; HTTP results must match the requested session. There is no speculative
whole-page transcript mode; the 1933 correction below retires that incomplete path.

`application/conversation/details.ts` merges presentation into identical source
rows under the same history revision. Operation statistics require the same
operation ID, state, update time and attempt. Streamed content and execution
capabilities always remain owned by the current canonical snapshot. Navigation,
canonical invalidation or disposal aborts the optional UI read; late responses
cannot replace a newer reader. An optional failure leaves readable content intact
and does not publish invented zero usage. A later canonical refresh can retry.

The DSH-aligned context and cumulative usage calculations are unchanged. First
readable content and completed enrichment remain separate measurements. The 1931
read model below replaces repeated ledger reads; context compilation still reads
canonical messages when its source revision changes.

Compression tracking keeps its Client/Session identity while optional statistics
are absent. The absence disables status reads and polling without forgetting an
observed operation or its completed refresh. A stored successful compression on
initial read is historical state, not a completion notification. Only the exact
operation observed queued/running or acknowledged by an explicit compression
request can trigger a completion refresh, once after successful readback. This
also covers immediate completion and completion winning a Stop race.

Without that distinction, a historical success refreshed the canonical core,
removed statistics and file presentation, reset the compression owner, and then
repeated on enrichment. The 1929 regression composes both hooks and the statistics
component. Its background browser comparison uses the actual desktop Vite entry,
frozen conversation content and controlled compression status: the old code
refreshes 21 times in five seconds and moves the composer by 33 px; the fixed
desktop/narrow cases each read details once with no refresh or steady-state
position changes. A newly completed operation refreshes once and settles.
Evidence is under `target/1929-scroll-stability`; no user database, model request,
foreground window or native desktop interaction is involved.

The 1930 follow-up checks the first optional-details arrival as well, rather than
starting observation after statistics are already visible. A nonempty conversation
keeps one passive statistics slot before the read; real data fills it without
moving the composer. Empty conversations keep no slot. Missing/failed usage stays
blank and makes no compression request. The same single-line geometry survives
completion refresh; narrow containers omit speed/cache previews while their
popovers retain the complete readings and coarse pointers retain 44px targets.
Controlled desktop/tablet/390px touch cases assert first-arrival and per-frame
composer displacement of zero, along with draft/focus and keyboard/touch popovers.

This is layout stability, not a solution to statistics read latency. The local
DSH checkout at e8f7b93a34 also reserves one minimum-height statistics row in
`InputBar.module.css`, and its sessionStats/tokenUsage projections fold durable
events, seed from history-page baselines and accept versioned cached projections.
Wanex still scans the existing session-wide sources inside readStatistics. A
durable incremental statistics projection with a source watermark would be the
separate data-path improvement; do not reintroduce that full scan into the first
content path or present paged-message counts as whole-session totals.

## Snapshot and event coordination

Directory actions already return a complete snapshot. A local `snapshot-updated`
notification delivers that snapshot to the visible reader without requesting it
again. Snapshot invalidations observed during an action are retained until its
readback. An invalidation is covered only when its explicit stream identity
matches and its sequence is at or before the canonical snapshot cursor. Attention
is processed independently before deciding whether another read is required.

Newer events, unknown positions, stream resets/gaps and failed aggregate readback
still request a fresh read. UI refreshes overtaken by an action use the same
coverage rule, preserving unknown invalidations instead of discarding them.
An acknowledged action is never replayed to repair readback.

## Tool evidence

Host presentation reads group exact tool coordinates by Turn using existing
bounded storage queries. Calls omitted from the bounded page use exact point
reads. Returned coordinates, Session, tool name, state, implementation and captured
presentation are still checked. Each evidence pass starts a fresh read scope;
neither evidence nor workspace authorization is cached across the two passes.
Workspace change reads reject irrelevant tool names before querying execution
records, then keep their existing transaction and observation checks.

Independent reads use bounded concurrency and preserve source ordering. History
author/task metadata, workspace change summaries and localized activity enrich
the same source projection independently before being merged.

## Pagination and limits

History uses its existing durable cursors and explicit earlier-history loading.
A page defaults to 100 stored messages, accepts at most 200, and keeps a contiguous
newest suffix within 2 MiB of serialized source messages. One atomic message is
always retained even if it alone exceeds that byte budget. Source provenance,
tool evidence and live input projections have their own existing limits; 2 MiB is
not a bound on the complete response envelope or JavaScript heap.

A page no longer expands every boundary Turn. A very long tool loop can therefore
be paged inside a Turn without silently dropping intermediate messages. Native
`turnIds + limit` queries select the newest bounded suffix in SQL and return it in
chronological order; session isolation and the 1–1000 query limit are retained.
Combining `turnIds` with `beforeSequence` remains invalid. The optional current
operation transcript also uses a bounded content window; execution and recovery
checks keep their original tool-record caps and fail-closed behavior.

## Rendering and reader ownership

Closed process and tool groups mount their inner contents on first opening, then
retain visited content. Existing disclosure state, detail authority and the safe
Markdown renderer are reused; there is no second parser or generic disclosure
rewrite.

`VirtualTimeline` uses TanStack Virtual for more than 24 historical response/row
units, with four units of overscan. The final assistant response stays in normal
document flow, including after settlement. Stable keyed wrappers preserve its
component identity as it becomes history. The existing conversation scroll hook
alone decides whether output may follow the bottom. The virtualizer maintains
measured history offsets and detached-reader prepend anchors; native overflow
anchoring is disabled for this container to avoid competing compensation.

`useTimelineReader` retains rows touched by focus, editing, disclosure interaction
or text selection. A multi-row selection pins its entire loaded interval so copied
text cannot omit an unmounted middle row. These pins last for the current mounted
conversation, so extensive reader interaction can intentionally increase the DOM.
Cmd/Ctrl+F temporarily mounts all loaded rows; Escape restores windowing.
Cmd/Ctrl+A inside the timeline similarly retains the loaded content until its
selection collapses. These controls do not search or load the whole stored session.
The right-side conversation map resolves offscreen targets through measured
offsets and mounts their row before applying the existing navigation behavior.

## Canonical previews and memory

Cold selection keeps the previous readable conversation while the sidebar marks
the pending target and actions remain blocked. The new conversation commits once
its canonical core snapshot supplies transcript, workflow/composer context and
cheap statistics together. No loading timer or artificial transition delays the
commit. Optional heavy presentation remains deferred.

Hover/focus does not request a speculative transcript. A transcript alone cannot
supply a whole-page preview: fabricating an idle operation and clearing workflows
hides the statistics footer and Goal strip, both of which then insert on canonical
readback. Adding one usage flag would leave the remaining missing context. The
1933 correction removes the queue, snapshot fabrication, navigation hover hooks
and unused read mode rather than expanding this partial second projection.

Previously visited canonical snapshots still render immediately as reading
previews. Each Client cache holds at most 16 snapshots and 8 MiB of serialized
UTF-8 data; oversized entries are skipped. This is an in-memory reading cache,
not a heap-size guarantee or persistent transcript store. Replaced generations
inherit drafts where supported but never inherit previews. Cached snapshots keep
their original cursor and workflow/layout facts, while current appearance and
navigation indexes are merged. Actions/uploads remain blocked until canonical
selection readback. Suppressing optional enrichment during validation does not
clear `operation.statisticsPending`; pending usage keeps its existing footer slot
independently of read scheduling. Known absence of usage reserves no blank strip.

## First-visit storage cost

The persistent system-service transport already keeps its process alive. It used
to open a new SQLite connection for every service method, however. A history read
with hundreds of storage calls repeatedly loaded the same database schema even
before the renderer had a conversation to cache.

SystemService now leases exclusive connections from a service-local idle pool.
At most four idle connections are retained; a borrower opens a connection if none
is idle, so nested calls never wait for a free lease. The mutex only protects
checkout/return; SQL executes outside it. Every
borrow reapplies foreign-key enforcement and its requested busy timeout. A lease
returns only an autocommit connection; unfinished transactions and panicking
borrowers discard their connection, releasing its locks through SQLite cleanup.
The pool retains no query results, read snapshots, permissions or evidence.
Independent evidence and authority passes still execute their original queries
and observe commits from other connections/processes.

## Validation

Regression coverage includes rapid selections, replaced owners, current preference
preservation, blocked preview actions, covered/unknown/new-stream invalidations,
readback failure, exact-coordinate batch fallbacks and changed/revoked evidence.

The 2026-11-13 comparison uses an isolated development database copy, production
React renderer, actual Surface/storage/workspace readers and production SSE under
Host CSP in headless Chrome. Original reports are retained in
`target/1924-session-performance`; accepted results and assertions are in
`target/1925-session-navigation`. Timings measure DOM update plus two animation
frames, not native foreground/compositor performance. No model inference or
user-database mutation is involved. Native interactive acceptance is not required
for this navigation change.

The first-visit follow-up is recorded in `target/1926-first-session-load`. Both
transports were confirmed persistent before comparing the same isolated data and
unoptimized native build. With no conversation preview cached, the two browser
samples changed from 502/498 ms to 325/339 ms (DOM update plus two animation
frames). A separate native-binary comparison across five conversations reduced
canonical reads from 409/264/226/228/122 ms to 232/141/111/115/50 ms; every complete
conversation projection had the same SHA-256 hash before and after. These samples
do not establish a latency bound for larger histories or native foreground frames.

The original timing-dependent rapid-navigation assertion is retained in the
failed `pooled-browser.log`: the faster backend completed before the third click,
so the second selection was legitimately no longer queued. The final driver
explicitly holds the first navigation response until all three clicks, retaining
the assertion that only the first and final queued targets are requested. Cold
single/repeat measurements have no artificial response delay. The original
preview, authority, refresh and no-work-replay assertions also pass. Rust tests,
storage-client tests, strict Clippy and formatting pass. Restart the desktop
development process to load the changed native service; renderer HMR alone cannot
replace that process.

The next follow-up is recorded in `target/1927-navigation-analysis`. On the same
isolated data and production React/Surface/SSE/CSP path, its two uncached samples
reach the visible transcript plus two animation frames in 148/149 ms, compared
with 325/339 ms above. Full optional details arrive in 349/346 ms from the click;
this work has moved behind content, not disappeared. Warm/prefetched samples
reach the same frame marker in 52/73 ms and remain read-only until canonical
readback. These are background diagnostics with a small sample, not native
foreground latency guarantees.

Renderer consumers import the preview helper from `@wanex/assistant-ui/client`;
the package root also exports server-side controllers and must not be a renderer
runtime dependency. The shared view projection reads command constants from
`@wanex/assistant/surface`, whose client entry reexports the existing constant
owner without importing the Assistant shell. A tree-shaken production bundle
alone cannot prove this boundary: Vite development evaluates runtime reexports.
`scripts/toolchain/renderer-boundary.test.mjs` rejects Node builtins anywhere in
the desktop renderer's parsed import graph, before unused code can be removed.
The 1928 correction also passes an isolated background Electron development
launch, page reload and HMR with draft/focus preservation, zero page errors and
zero shown/focused windows; evidence is in `target/1928-renderer-boundary`.

The final synthetic 200-message browser cases at 1440/390 px initially mount
10/9 units. They assert cold bottom positioning, offscreen map navigation,
prepend anchor preservation, selected DOM/text retention, loaded-history Find,
editor identity/focus/draft retention, explicit return to following and one-pixel
upward reader detachment. The real-data cases retain rapid-intent coalescing,
no duplicate aggregate refresh, inert previews and no action replay assertions.
The final request review also found that cached core snapshots could start
enrichment before canonical readback. `navigationPreview` now suppresses that
pending marker only in its reading preview, retaining the original cached value.
The strengthened real-browser assertion permits exactly one details request for
warm and prefetched navigation. Earlier samples measured 194/186 ms while the Host
test suite ran concurrently. Both earlier evidence and the final report are
retained; the variation reinforces that these are diagnostics, not benchmark
guarantees.

UI 842, Desktop 314, Host 687, Assistant 180, App 198, Storage 100 and Rust 238
tests pass, as do changed-package type checks, root lint and strict Clippy/fmt.
The JavaScript production dependency audit reports existing MCP transitive
Hono/node-server advisories; it is not a clean security gate. No native interactive
suite or paid model request was run, and no user database was modified.

## Durable statistics (1931)

The Session storage domain now owns a transactional source clock, bounded compact
source pages and a disposable checkpoint. SQLite triggers update changed source
identities in the same transaction as invocation, turn-binding, tool-timing,
auxiliary-accounting, message, history-edit and context-epoch changes. Repeated
updates replace one source slot; a deleted/re-written accounting source invalidates
the old fold. The monotonically increasing source revision is independent of wall
clock timestamps. Source pages contain at most 256 entries and must agree on one
revision. The summary-only read uses indexed point/tail lookups and never fetches
the fold state, transcript bodies, tool arguments or response text.

App owns the fold state and calls the existing Runtime provider-count normalizer.
Storage projects usage opaquely, with no provider-specific field names. A changed
physical invocation replaces its previous contribution, a billed retry is a
different invocation, and auxiliary usage checkpoints fold by call sequence. Only
canonical numeric counts survive in the fold checkpoint; raw usage/metadata are
discarded. Persisted counts are not normalized twice. Binding checks still precede
usage contributions, including after restoration. OpenAI, Anthropic and Gemini
persistence/context tests cover their different inclusive-count conventions.
The existing projector computes the summary from those compact slots; this is
incremental source I/O, not an O(1) accumulator or an incremental context compiler.
A current checkpoint needs neither a ledger read nor context compilation. Changes
to context sources retain the exact existing whole-message/epoch algorithm.

A checkpoint write is compare-and-set against both source and context revisions.
A concurrent change restarts the observation at most twice, never the model/tool
work. A new algorithm version cannot be overwritten by an older reader. Bad or
incompatible fold state rebuilds from authoritative records. The checkpoint's
numeric summary is separate from its source state, so a canonical read loads just
the summary. Ordinary refresh retains the last whole accepted snapshot, including
context, until a new coherent projection is available (1974). A new turn without
a successful context anchor must not replace it with a context-less summary.
Retained values keep their accepted revision and are pending internally; the UI
adds no loading copy or placeholders. Exact endpoint and immutable history-revision
provenance revoke context on real model/history replacement; source resets and
verified absence revoke the entire snapshot. A version2 disposable envelope stores
this App-owned provenance without changing native schema or public types. The UI
rejects a lower statistics revision inside one operation/history identity, and a
verified empty summary carries the native observation watermark so it can remove
previous statistics.

The derived tables have their own additive format and transactional one-time
bootstrap for existing stores. They do not change the authoritative baseline
schema version or require deleting a user's store. They are cache data, not
configuration entries or a second source of truth. There is no new package,
dependency, polling loop, timer or execution lease. The reader borrows the existing
store. Its in-flight reads are scoped to exact session/turn/model and removed
after settlement. A bounded32-session observation map retains accepted snapshots
on read failure, not execution authority. Both source/context clocks and accepted
context cuts reject slower old responses, including after a verified reset. Same-turn
summary reads remain one accounting read; a turn boundary checks only immutable
history-revision identities. No UI retention cache or additional polling is used.

Canonical reads request cached statistics. Targeted optional details catch up the
checkpoint; the former transcript-only whole-page preview was removed in 1933. Existing
summaries render with canonical content, including after restarting the service.
A nonempty conversation known to have no usage does not reserve a footer. Only a
true unknown initial summary needs the compact pending slot. No fake zero counts,
loading caption, new button or persistent empty strip is introduced. Compression
tracking keeps the 1929 identity/completion semantics.

Evidence is in `target/1931-statistics-projection`: five isolated existing sessions
produce exactly the same numeric summary as the old full-ledger calculation, and
reopening a new native process retrieves that summary with one accounting command.
The final background samples measure summary reads at 0.28–0.46 ms and initial
materialization at 2.75–27.61 ms; concurrent whole-workspace verification makes
comparative timings noisy. These are diagnostics, not native foreground navigation
benchmarks. The important checked boundary is one summary command and no ledger
scan for a current checkpoint. Actual Surface reads carry statistics before optional enrichment with
one summary command and no provider-invocation/accounting-event scan. Nine actual
production-renderer/CSP cases cover cached/unknown/known-empty, desktop/tablet,
390px touch, both languages/themes, completion refresh and optional read failure.
The nonempty cases have zero sampled composer displacement. Draft/focus,
keyboard/touch details and zero external requests remain asserted. Failed initial
schema-fixture, type-check and overbroad diagnostic assertions remain recorded.
A complete-gate graph fixture also exposed same-millisecond ordering ambiguity;
its IDs now follow the asserted `(createdAt,id)` order with every policy assertion
unchanged. A stale checkpoint with missing fold state rebuilds from all sources,
so only applying its delta cannot silently lose old usage.

## First-entry correction (1933)

User review rejected the earlier first-entry claim. The 1931 browser cases started
with canonical snapshots and sampled after 250ms; they missed the Desktop hover
preview. The production-entry reproduction records a 33px composer displacement
and 73px viewport displacement: the missing statistics footer accounts for 33px,
and the missing Goal strip for another 40px. The before driver and frame data are
retained under `target/1933-navigation-layout`.

The corrected Product journey commits only canonical page context on cold entry,
and retains cached canonical navigation. Nine controlled browser configurations
sample every frame from the first target content, through delayed selection and
optional details, including missing/current/no usage, Goal presence, keyboard,
390px touch, normal/reduced motion and optional/selection failures. Core-to-details
composer, viewport, footer and last-row displacement are all zero; cached core
previews preserve layout even while detail scheduling is suppressed. Draft/focus,
failed selection restoration, no hover requests and no external requests are
asserted. Fixture/locator/type failures remain recorded alongside final reports.

Four additional headless production-renderer runs use actual Surface, SSE,
workflow, storage and native service readers over an isolated database copy.
Cold first target frames were 209/206ms and a warm frame 86ms, including browser
click dispatch; these are diagnostic background samples, not foreground latency
bounds or a direct benchmark against older timings. Composer and viewport ranges
remain zero. Rapid selection publishes only the first in-flight and latest queued
request, with no work/tool replay or redundant aggregate refresh. Details still
load once behind canonical content. No user database, paid Provider request,
visible/focused Electron, native dialog or clipboard operation is involved.


### 文件更改详情是局部证据（1984）

`read-workspace-change`不重读聚合会话，不写Surface快照，也不占用快照写队列。
迟到读取返回当前快照；读者只采用其精确changeRef的详情，不发布附带快照。
否则精简摘要与异步observed补全会来回改变分组，导致自动读取和挂载动效循环。
实际批准/应用/撤销等写操作仍采用canonical快照，并保留冲突与所有身份边界。
