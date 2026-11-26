# Assistant execution and delegation

Ordinary conversations share assistant definitions with group members and may
delegate bounded read-only or isolated-proposal child tasks. Children are separate durable executions,
not hidden groups or permanent group members.

## Implemented foundation

An assistant profile owns identity, working rules, optional model/reasoning
preferences and a tool preference ceiling. Ordinary conversations and group
members resolve the same immutable profile-version evidence and use the same
Host tool filter. Runtime only receives generic model selection, instructions,
tools and admission conditions. Application identity remains in Assistant Host.
Neither a profile nor its instructions grant access to files or external tools.

A new ordinary conversation starts with General and accepts a question immediately.
The composer offers an optional searchable assistant picker. Saved assistants also
provide a Start conversation action in Settings, behind its existing unsaved-draft
guard. Selecting an assistant does not submit, provision a Session or erase text.
Selection drafts belong to the Client and conversation; submitted choices live in
the canonical input origin. Starting another new conversation returns to General.

Switching assistants affects the next question in the same conversation. They
share that conversation's visible history; private conversations are not imported.
This differs from group members, whose private execution Sessions remain isolated.
Historical reply metadata keeps the exact admitted revision; the UI shows its
name and avatar. Updating a profile changes subsequent questions and never
rewrites old authors.

Per-assistant composer model and reasoning overrides are submitted per turn and
persist with the selection. They do not change the global default or profile.
Queued questions inherit the current assistant/overrides and freeze their own
admission. Response retries use the source assistant version and its saved
choices; they retain existing side-effect and exact-operation admission fences.
The effective model drives the composer readiness and attachment presentation.
Optional next-message prediction uses that conversation's selected model.

A read-only assistant has no writing or execution tools. The composer reflects
this limit and keeps broader session modes unavailable while it is selected.
The existing folder controls still manage the actual Host grants. Archiving blocks
new ordinary admissions; it does not cancel an already admitted response or remove
historical evidence. The user can select General or another assistant to continue.

Ordinary recall includes only explicitly saved, relevant memory for the selected
assistant, bounded to ten records, 16000 text bytes and 32768 evidence bytes. It
excludes other assistants, group/project memory and unconfirmed suggestions. A
content-addressed snapshot records the exact text/versions for admission/recovery;
forgetting remains a live check before compilation. Used-memory reads validate the
exact Session/Turn/binding. There is no automatic promotion of conversation content
into durable assistant memory.

## Bounded child tasks

An ordinary interactive parent or an active, exactly materialized group member
may call `agent_delegate` with one or two named
tasks and explicit context. Disabling the assistant's delegation preference omits
the tool. Children receive that handoff and the same frozen assistant instructions,
model and permission ceiling; they do not receive the parent transcript or another
private conversation. Exact read-only tools come from the parent's admitted
snapshot. Default access is `read_only`. Explicit `access: isolated` also permits
exact admitted Tools with the trusted `isolated` effect-scope contract. The
existing isolated-change Tool prepares text edits in Git worktrees and runs only
authorized project-profile checks. Read-only assistants and executions without
that capability cannot admit isolated children. Direct original-workspace writes,
arbitrary commands, new access requests, recursive delegation and fresh working
directory allocation remain unavailable. Live ancestor revocation still
restricts every child. Profile changes cannot widen admitted work.

Protocol/Storage's optional `agent_tasks` deferred-Tool operation owns the atomic
handoff, using existing delegation graphs/nodes, Session/Turn jobs and leases. A
child has scope `agent_task` and stays out of ordinary recents and group members.
Generic graph mutation cannot take over this lifecycle. Runtime exposes a neutral
Tool factory; Assistant Host supplies inherited context and safe presentation.
No new package, SQL table, store version or scheduler/lease subsystem is added.

Limits are two children per call, six per parent Turn, depth one, six steps and
4096 maximum output tokens per child (or the lower parent limit). The Host's
existing shared pool has two workers; Runtime/SDK's default remains one. Jobs
share an existing parent budget grant when present. Automatic settlement commits
that grant only after all linked jobs finish; explicit budget commands retain
their owner. A parent without a grant does not manufacture a token/cost budget.

The parent releases its worker while waiting. Each terminal child freezes a
UTF-8-safe result of at most 8192 bytes. The Tool returns all-settled results after
every child terminates, including safe failure/interruption status, and the parent
is responsible for the final answer. A child event refreshes parent presentation;
its text never enters the parent stream. Results remain untrusted source material.
The UI shows real queued/running/stopping/terminal states, and each finished result
can be expanded before its sibling finishes. User disclosure choices survive
normal refreshes and locale changes. No token polling or duplicate Tool row is
needed; failed delegation admission remains visible.

Stop cascades to queued and running children and waits for durable terminal
evidence. Restart preserves completed results and does not replay unknown Provider
or Tool outcomes. Once an interrupted result is frozen for the parent, generic
Tool reconciliation cannot resume the child. Explicit abandonment may close its
evidence without rewriting that result or prematurely committing a shared grant.

## Public queries

Workspace Hosts expose two built-in read tools to eligible interactive turns.
`web_fetch` opens a public URL supplied in that turn's durable user input and
returns bounded HTML text, plain text or JSON with the source URL. Direct
connections use validated public addresses, including on redirects. There is no
browser session to load JavaScript or authenticate. `weather_forecast` contacts
Open-Meteo's fixed geocoding and forecast endpoints. It reports locations and
forecast values in the city's local calendar and preserves unknown values.
One call can cover a single day, the remaining Saturday/Sunday of the local
weekend, or one to seven consecutive dates. Resolve relative dates against the
forecast response's local calendar. A partially covered span returns the
available days and identifies the missing dates. Both the parent and delegated
tasks can use the same contract. Earlier admitted turns retain the day-only
declaration. Ambiguous city names stay unresolved unless a second lookup of a Chinese
municipal name identifies one exact city-level match.

The executable startup roots can provide HTTPS proxy settings for the fixed
weather endpoints. The Host never adds those settings to a tool declaration,
an execution binding, or a response. User-supplied URLs use the dedicated direct
transport. Public fetch needs no extraction service key. The integrated weather
route uses Open-Meteo's noncommercial service.

The parent can declare required query tools per delegated task. A child can
receive only the requested built-in queries that the parent already has in its
frozen tool snapshot. Host filtering and native admission both verify exact
tool identities. This grant confers no command execution or general network
capability. Child completion still records whether the execution settled,
while the result and Lunar row separately show whether the tool found data,
timed out, or returned a partial or unavailable result.

Trusted Desktop, Web CLI and Server startup can opt into Tavily web search
with `WANEX_TAVILY_API_KEY`. This enables a metered basic query tool for the
primary assistant, with at most five results and a bounded deadline. The Host
keeps the credential out of tool declarations, snapshots and results. Fetch can
consume a URL from a successful first-party search in the same input and turn,
including a delegated read using the parent's evidence. It still verifies the
public destination and redirects. A missing key leaves normal link reading
and weather available.

## File discovery and document reading

The Workspace Host offers glob-based file discovery and literal text search.
Each call selects one previously authorized folder, using its root or grant
identifier or the current working directory. Results contain root-relative
paths, line numbers and previews. The scanner skips hidden files, dependency
trees and symlinks and caps directory traversal, scanned bytes and result size.
It uses the borrowed Workspace filesystem instead of a shell command or index.

The document reader uses the same authority and a bounded stable file copy.
It reads PDF text by page, DOCX text by paragraph with heading markers, and
XLSX values by sheet, row and cell. Format parsing is lazy on the Host. Office
reads consume only selected archive entries and never follow external
relationships or evaluate spreadsheet formulas. Image-only PDFs have no
extractable text. Conversation attachment admission continues to use its
native model modality contract.

Read-only children use the same admitted tools. Isolated workspace children
resolve the paths against their own worktree. Previously admitted turns
reconstruct only the declarations they already carry.

## Isolated child proposals

Children retain the inherited model, instructions and permission ancestry. Access
mode never disables the Tool filter or grants a more permissive sandbox. Existing
WorkspaceTaskRuntime owns snapshots, execution scopes, verification, immutable
collection, previews and cleanup. Host-only Git control helpers need repository
administration writes for their lock/objects/refs; the child/project command scope
is separately confined to its worktree. Validated native helpers preserve original
content and reject executable Git filters. There is no second model loop,
worktree manager or execution lease.

The parent transcript attaches actual child proposals to its delegation Tool.
Every review/apply request verifies the parent execution, reserved graph, child
Session/Turn/job and child Tool evidence. References are bound to the parent
conversation; checksums alone are never authentication. Application reuses existing
diff, approval, conflict and undo owners. Live ancestor revocation blocks writes.
Original files remain unchanged until user application. Conflicts preserve
intervening edits; undo retains the same checks and is not guaranteed rollback.

Stop waits for Tool settlement and actual process cleanup. Already written
isolated changes can survive as an incomplete proposal; Stop never means rollback.
Native cancelled Tools keep their no-result invariant. Review can resolve only
the exact implementation/configuration and input-derived, released WorkspaceTaskRun
with matching principal/root/proposal identities. This uses durable workspace
evidence without synthesizing a canonical Tool result. A bilingual notice identifies
partial changes before approval. Restart retains references without effect replay.

A required verification command that fails with proven process cleanup produces
an incomplete proposal with a failed Tool/verification result. Its actual edits
remain reviewable; failure never becomes a verified-success claim. Unknown
execution/cleanup, revoked authority, unsafe projection, preparation and preview
failures keep their existing attention/recovery boundaries instead of publishing
a proposal from uncertain evidence.

The bounded `isolated` Tool remains useful for a complete declared text change.
`isolated_workspace` instead requires an explicit admitted rootId and gives one
child Session/Turn one persistent worktree. Its read/list/image/edit and structured
command Tools retain exact inherited descriptors and implementation bindings while
targeting that worktree. The child can read its intermediate edits. Original
absolute paths, foreign roots/grants, Git control writes, access requests and
recursive delegation remain unavailable. Commands require exact admitted programs
and real OS enforcement; there is no unrestricted fallback.

Runtime owns a neutral process-local execution completion resource. It joins the
existing WorkspaceTaskRuntime before canonical Turn/final-response publication,
including failure, cancellation, lost ownership and early context rejection.
TaskRun root/principal/job/Session identity is also checked by native admission and
child-result settlement. Known verification failure with proven cleanup produces
an incomplete proposal. Unsafe collection or uncertain execution retains attention
and the worktree; it cannot produce a final verified-success claim. After owner
loss, native recovery never requeues the persistent model execution, including
before its first Provider call. Existing scheduler maintenance reconciles an
expired workspace attempt; no Host polling or second lease is added.

The selected root's frozen instructions and scoped read instructions remain
available. Permission revocation fences every Tool and each profile phase through
the existing ordered permission owner. Internal stable transaction locks are kept
on disk but excluded from snapshots and proposals. The linked Git marker uses
read-only advisory locking and remains protected in both filesystem guards and
actual command OS policy. Completed proposals retain parent-bound review, Apply,
conflict and Undo behavior across restart without replay.

## Group-member private children

A group member can launch private children for its own admitted assignment, using
both discussion delivery and coordinator-delegated member work. Team validates
the exact input/Turn/job, persisted source origin, active member/principal, open
conversation/round and current live coordinator where applicable. A scoped Session
or prompt-supplied group ID is not authority. Children retain agent_task scope and
never join the group roster or recents, impersonate a member or publish directly.
`team_delegate` continues to address persistent members; `agent_delegate` addresses
temporary private tasks. Existing limits and budget ownership remain unchanged.

The child resolves the original member's frozen assistant/model, permission and
tool ceiling. Automatic context contains identity/rules and explicit handoff;
it excludes the original assignment, public history and private execution
transcript. An inherited bounded public-history Tool retains its live membership
checks and fixed source boundary. MCP uses the waiting parent's generation;
children cannot acquire a fresh generation or request more authority.

Existing ChildTasks appears in member activity. A child result may be inspected
while siblings run, and its same disclosure node survives member publication.
Only the member's final response enters public group messages. Published activity
retains proposal cards without duplicating private transcript text. Older member
execution is read lazily from its exact Turn; Assistant attaches safe modification
summaries from that Turn's original Tool coordinates. It never substitutes the
newest Session transcript for the requested execution.

The existing result reader collects current member proposals and accepts an
explicitly opened historical card's admitted summary within the selected group.
Changing groups clears that selection before display. Native reference, generation,
ancestor-permission, conflict and review checks remain authoritative. Historical
proposal reading does not require its old round to remain open. Group/member Stop
uses the existing cancellation cascade and waits for children; reload/restart
retains evidence without inference or side-effect replay.

## Remaining candidates

Explicit planning and broader automatic delegation require a demonstrated workflow
that improves the existing planning/approval owner. No separate planner loop,
unconditional delegation, prompt-only Plan persona or recursive execution is
implemented. The current Tool already lets a model choose bounded useful tasks.
Development dependency security remains an independently recorded maintenance
limitation; it must not be hidden by a feature-completion claim.

## Foundation validation (2026-11-02)

The affected package checks pass, including UI generation freshness. The full
Host suite passes 601 tests, Assistant 173 and UI 722. Focused App/Runtime model
selection suites pass 21/29 tests; a final 30-test Host run covers the completed
conversation integration, group adapter and selected-model prediction changes.
The final draft-ownership cleanup also passes 220 focused UI tests and a fresh UI
generation/type check. Logs are retained under `target/conversation-assistants-*.log`.

`scripts/prove-conversation-assistants-desktop.mjs` exercises real Electron through
the existing Desktop development lifecycle, with an isolated profile and local
controlled SSE provider. The accepted run is
`target/conversation-assistants-proof/run-qcSgEx/result.json`: four conversation
requests, zero prediction requests and no page errors. It verifies direct General
chat, assistant identity and read-only tool filtering, picker search/Escape and
draft preservation, switching back to General, starting from assistant Settings,
reload/restart without inference replay and clean shutdown of owned processes.
Screenshots cover light/wide and dark/wide/narrow, including reduced motion at
390px and the open picker. No paid Provider request was made.

An earlier repeat (`run-3qCAvb`) passes the same requests, interaction and cleanup
checks but records one Chromium ResizeObserver delivery warning during the
viewport/theme sequence. Its origin is not established; the existing conversation
scroll and model-popup CSS owners were unchanged. The warning is retained as an
open diagnostic observation, not counted as clean console evidence.

This is development-client acceptance. It does not claim a new packaged Desktop,
full Rust/SDK/distribution gate or pixel approval of native window controls.

## Child-task validation (2026-11-02)

The final frozen complete gate passes in
`target/agent-tasks-verify-final.log`: Runtime 683 tests plus one existing skip,
Host 608, App 160, Assistant 174, UI 724 and Desktop 254. Rust passes 223 tests
across its binaries, formatting and strict all-target Clippy. All 64 Eval
scenarios, 31 SDK API reports, four packed external consumers, installed Server,
installed TUI and compiled SDK determinism pass. The 2616 sealed source/test/config
files remain byte-identical after both the full gate and the following Desktop
proof. Earlier failed attempts remain in their separate logs; no deadlines,
secret-nonleak checks or old behavioral assertions were weakened.

`scripts/prove-agent-tasks-desktop.mjs` runs the actual Electron development client
with an isolated profile and local controlled SSE Provider. Its final receipt is
`target/agent-tasks-proof/run-RAPAvg/result.json`: seven conversation requests,
zero prediction requests and zero page errors. It verifies two simultaneous
running children, explicit-context isolation and restricted tool declarations,
independent first-result expansion, parent synthesis and preserved disclosure,
keyboard activation, English/dark/390px/reduced-motion presentation, no horizontal
overflow, cascaded stop and no inference replay after reload/restart. All four
screenshots were visually inspected and owned processes were cleaned up. No paid
Provider request was made. This is development Electron feature acceptance; it
does not claim a newly packaged Desktop UI or native-window pixel approval.
Electron logs retain an `fs.Stats` deprecation warning; the page-error list is empty.

Native lifecycle tests include invalid/stale zero-child admission, exact repeated
handoff, limits/recursion rejection, bounded UTF-8 results, unknown-outcome restart,
queued/running cancellation, shared-budget settlement and rejection of recovery
after a child result has been consumed. Actual Host integrations cover success,
failure, stop, live parent permission revocation, disabled delegation and a real
stdio MCP read from both children while excluding the parent's external MCP tool.

Production JS and Rust dependency audits pass. The complete development dependency
audit still reports GHSA-g3hv-75wg-m249 (`minimatch`) and GHSA-3g3m-2fjr-6pw4
(`glob`) through API Extractor/Electron packaging. Upstream's current dependency
ranges do not admit the audited safe majors. No advisory ignore or unreviewed
transitive major override was added. This remains a separate SDK/distribution
maintenance limitation; the complete security audit is not claimed as passing.
The next-route review and acceptance conditions are recorded in external
implementation/1893. Writable children, group-member child launch and an explicit
planning workflow remain outside this completed read-only phase.

## Isolated proposal validation (2026-11-02)

Stage 4A passes the corrected frozen complete gate at
`target/child-proposals-verify-final.log`: Runtime 685 plus one existing skip,
Host 621, Workspace 160, Assistant 174, UI 725, Desktop 254 and Rust 224.
Rust fmt/strict Clippy, Eval 64, SDK reports 31, four packed consumers,
installed Server/TUI and SDK determinism pass. The 2622-file source seal remains
unchanged after the final serial Electron proof.

`target/agent-task-proposals-proof/run-FIwpXf/result.json` records five local
conversation requests, zero prediction requests, zero page errors and clean
owned-process shutdown. Actual review/apply/keyboard-undo, persisted undone state,
no replay after reload/restart, bilingual themes and 390px/reduced-motion reader
checks pass. All three final screenshots were inspected. This is development
Electron acceptance, not newly packaged Desktop or native pixel approval;
Electron's fs.Stats deprecation remains in its log.

Production JavaScript and Rust audits pass; the previously documented development
dependency advisories remain. Real Host tests include actual macOS enforcement,
cancelled partial proposals, known failed verification with proven cleanup,
foreign-parent rejection, revocation, conflicts and immutable references.
Persistent execution is the next separately frozen phase in external 1895;
group children and explicit planning remain subsequent work.

### Persistent execution acceptance (1895)

The frozen full gate passes with Runtime 698/one existing skipped, Host 629, UI 725,
Rust 227 total, Eval 64, 31 SDK entries, four external packed consumers, installed
Server/TUI and deterministic SDK artifacts. Serial dev Electron proof uses nine
local requests and verifies iterative intermediate reads, authorized command output,
review/apply/keyboard undo, refresh/restart without replay and bilingual dark narrow
reader behavior. It does not assert packaged Electron/native pixel acceptance.
Completion rechecks existing worker ownership after awaited resource cleanup and
before native settlement; the native lease CAS remains authoritative. Held-cleanup
lease loss/shutdown tests reject final success and final assistant publication.

## Group-member child acceptance (1896)

The final frozen complete gate passes in `target/team-child-verify-final.log`:
Runtime 698 with one existing skip, Host 638, Assistant 174, Workspace 162, UI 728,
Desktop 254 and Rust 229. Rust formatting/strict Clippy, Eval 64, 31 SDK reports,
four packed external consumers, installed packaged Server/TUI and deterministic
SDK artifacts pass. The 2632 source/test/config hashes and file inventory match
before and after the following serial feature proof.

`target/team-child-tasks-proof/run-OBFJOc/result.json` records passed=true, 15 local
controlled requests, zero predictions, zero page errors and owned-process cleanup.
The actual Electron client exercises overlapping children and independent keyboard
result inspection without changing the roster/recents, preserved open-result DOM
through member publication, iterative isolated read/edit/check, explicit native
review/approval/Apply and keyboard Undo. Stop joins cancelled children. Restart
does not replay inference and retains the exact historical proposal's Reapply and
ready review. English/dark/390px/reduced-motion and no-horizontal-overflow checks
pass. All five final screenshots were visually inspected. This is development
Electron acceptance; no new packaged Electron UI or native pixel approval is
claimed. Native stderr retains fs.Stats and a Vite proxy diagnostic.

Production JavaScript and Rust dependency audits pass. Complete JavaScript audit
retains the two existing upstream development-dependency advisories described
above. The next-route review is external implementation/1897; it freezes safe
dependency-owner acceptance and rejects speculative extra planner loops. Explicit
planning is not marked complete. No paid Provider, new dependency/schema, commit,
push or Actions run was introduced by this phase.
