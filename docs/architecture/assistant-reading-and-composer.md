# Assistant Reading and Composer

The shared Assistant UI preserves the existing App, Host and Runtime owners.
Its implementation route and acceptance records are external implementation
documents 1849 through 1858. The independent HTML prototype is a design baseline,
not a runtime authority or a source of production metrics.

## Navigation and Input

The desktop window bar owns the fixed sidebar toggle. The collapsed desktop
sidebar is a narrow action rail; phones retain the modal drawer. Recent sessions
appear once, followed by calendar-based date groups; empty sections are omitted.
The existing Team conversation owner remains the group implementation.

The composer add menu invokes existing attachment and folder capabilities.
Permission checks and directory grants remain Host-owned. Model search only
filters configured endpoints and does not discover or invoke a Provider.
Workflow and command drafts are session-scoped presentation state, not execution
permission. Reopening a command restores parameters, never a prior authorization.

## Structured clarification

Ordinary root conversations and Plan mode expose `request_user_input` when the
admitted tool snapshot includes it. The model may ask one to three bounded
plain-text questions, each with up to four options or free text. It should ask
only for unresolved decisions and use this tool alone in its batch. Group members,
delegated children and unattended background work do not inherit an interactive
question channel.

The question card takes the composer's place while pending. Options have no
preselection and never send on click; free text can replace or supplement a choice.
Multiple questions use Back/Next with all answers sent together. Collapse keeps a
visible waiting entry. Session/request-scoped drafts survive collapse and UI
navigation; an unsuccessful send preserves the answer for retry. The main draft
stays mounted and returns when the question settles. Skip explicitly returns an
unanswered result; Stop cancels the turn. Neither grants permission or approves a
plan. Application controls are localized; model questions and user answers remain
unaltered plain text.

The system service owns one atomic deferred-tool handoff, releasing the worker and
job lease while waiting. Questions belong to the immutable execution input and
answers to its terminal result, so no second question table or in-memory waiter
owns recovery. Restart restores the same request without a Provider call or tool
replay. The safe surface uses opaque request identities; the native transaction
checks exact Session/Turn/input/job/source/call/creation evidence, question IDs,
option membership and bounded text. Matching retries succeed without a second
state transition; conflicting, stale and cross-session answers fail. Questions retain their
full text while activity previews have independent UTF-8 byte bounds.

## Conversation actions

The composer add menu offers Plan mode, Set goal and Temporary question directly.
There is no combined Workflows panel. The existing task management destination
continues to own scheduled/background work.

Plan mode uses the ordinary streamed conversation, including clarification and
read-only investigation. A compact composer control shows the mode and exits it.
The Host restricts the admitted tool registry and permission policy to reads under
existing authority; instructions alone do not enforce this restriction. Commands,
writes, delegation and additional permission requests are excluded. The mode is
closed to later automatic tool composition, including media generation. Delegation
is excluded before policy wrapping so admission and execution reconstruct the same
frozen permission evidence for both the default and a selected assistant. The mode is
captured in input origin evidence and survives active projections, queued follow-ups,
regeneration, historical question edits and restart. An assistant's identity, model selection and narrower
capabilities remain in force.

A single complete `proposed_plan` block outside code fences marks a final plan.
The conversation renders its Markdown without protocol delimiters. Only a completed
current plan exposes Implement this plan; a discussion or partial response cannot
be approved. Execution captures the exact durable response and immutable Provider
checkpoint without a second generation call, then uses the existing proposal
approval/execution transaction and source-head checks. Retried execution keeps its
identity and cannot create duplicate work. Implementation leaves Plan mode, preserves
the chosen assistant and rechecks ordinary permissions; approving a plan grants no
new filesystem or tool authority.

The ready plan card also offers Edit plan. It uses the main composer in Plan mode,
preserving an existing draft and its selection. An empty draft receives a contextual
placeholder, scoped to that Session and proposal operation; leaving Plan or receiving
a new proposal removes the hint. An active Goal must first accept the ordinary
revision-scoped pause. The edit entry itself does not rewrite history or approve work.
Both card actions lock while execution is pending. Rejection retains a localized
inline error and the same execution identity for explicit retry. If the canonical
response retires the card, the conversation error owner retains safe feedback.
Conversational plans use one explicit, contiguous top-level numbered list for
structured steps; indented Markdown remains each step's detail. Ambiguous older
responses retain their full text and one implementation step. Preview and capture
share the same parser and IDs; reading never creates a proposal or calls a model.
The source card preserves any surrounding commentary and authorized attachments.

Only a durably approved, exactly bound execution receives `report_plan_progress`.
The App owns this tool because it owns PlanProposal semantics. It accepts only the
approved step IDs and pending/running/completed reports. The successful standard
Tool journal is the record; there is no mutable parallel progress store or new
native schema. Projection verifies proposal revision, execution binding, admitted
tool binding, immutable source call/input, unique successful result and content
digest. Reports follow source sequence/call order. A successful turn never marks
unreported steps complete. Terminal cancellation/failure stops visual activity and
retains confirmed partial progress. These are model reports, not independent
verification of task correctness.

History enriches only plan source messages in the bounded loaded window, using
point reads plus at most 1000 execution/message records per executed plan. An
incomplete journal read omits the derived count/bar. The exact single-message
lookup retains its lightweight contract and does not load plan journals. Saved
source cards retain progress across later turns and restart. Current execution
reuses its source card; when its source is outside loaded history it presents one
current card. Plan metadata never determines conversation mode: editing, queued
follow-ups and regeneration use the explicit admitted mode, so an execution card
cannot accidentally re-enter Plan mode.

Approved execution receives a fresh workspace context under current permissions,
after the Host checks the persisted approval, revision, Session and exact execution
binding. A Plan origin alone conveys no authority. The execution retains the source
conversation's model and selected assistant; independent Plan workflow calls retain
their ordinary active-model selection. Restart and a remounted execution button
reuse the proposal's one execution, including when the original acknowledgment was
lost. The admitted input projects its actual mode, so stale local mode drafts cannot
put an accepted execution back into Plan mode after reload.

The conversation shows only a localized “Implement this plan” confirmation. Its
presentation marker derives from input provenance, never an English text prefix.
Canonical input content stays intact for the model and safe regeneration; Assistant
history and live projections remove internal instructions from visible parts and
copy actions. Synthetic confirmations are not editable questions. As with ordinary
conversation, a mutation blocks regeneration; a read-only execution can retry
without duplicating the user confirmation or exposing internal protocol text.

Plan acceptance performs an actual file write and reads the file back before the
controlled Provider returns its completion text. Host integration also verifies
read-only assistants, permissions revoked before execution, model preservation,
execution retries and restart. Desktop acceptance runs in the isolated background
suite described in `desktop-acceptance.md`.

Goal and Plan can be chosen before the first message. Goal selection changes the
main composer; submitting the objective creates the ordinary conversation and Goal.
There is no Goal setup form or required scheduling/verification input. Internal
attempt limits and independent verification still bound autonomous execution.
The chosen assistant, model, reasoning and attached resources are frozen for Goal
continuations and restart. A durable, bounded input seed preserves exact retries;
start acknowledgments consume only the resources admitted with that seed.
A compact row above the composer shows the objective and actual state, with
pause/resume and details. Settled state stays available for review; there is no
percentage inferred from attempt counts. The details panel shows the full objective
and an initially collapsed execution history. It does not edit an admitted contract.

Independent completion checking never maps a parsing, timeout, or evidence failure
to another execution. Each completed attempt gets at most two automatic checks,
reserved as one durable batch by Config CAS. Unfinished reservations park on restart.
An inconclusive result pauses with the typed `verification_inconclusive` reason and
retains the exact active attempt; explicit retry resumes verification of that result.
The resume command acknowledges durable state without waiting for inference. The
existing event stream refreshes the final state. A definitive, adequately evidenced
failed check can still continue work, carrying completed results and remaining work.

Verification uses bounded, structurally valid recent evidence, with omitted records
and excerpts declared explicitly. It excludes private reasoning; incomplete evidence
cannot authorize another execution. Checks use the frozen model/connection descriptor
and model-default reasoning, with 1,024 output tokens and a 120-second deadline per
check; changed endpoint configuration is rejected before dispatch. The default UI
shows localized status and "Retry verification", not raw infrastructure errors.
Automatic continuation is a process note rather than a user bubble; its canonical
instructions remain stored for Provider replay but are removed from App/Assistant
display projections. Execution counts no longer claim to count user questions.

Changing Plan during a response selects the mode for the next queued message;
it never changes already admitted work. Choosing Plan pauses an active Goal before
switching modes, and stale asynchronous callbacks cannot affect another draft.
Temporary questions appear only after a main conversation exists. Their rich-text
answers stay outside the main history. Bring into conversation appends the question
and answer to the existing draft for review, without submitting it. Panel drafts are
isolated by session, closing restores focus, and narrow screens use a modal drawer
with a keyboard focus boundary.

The UI retains existing theme/radius/focus tokens and reduced-motion behavior.
Acceptance covers light/dark, Chinese/English, 1440/768/390px, real pointer and
keyboard interaction under the Host CSP, plus hidden installed Electron journeys.
Native focus and OS effects are reserved for dedicated interactive runners.

## Host context and permissions

Host-supplied composer context remains available after a conversation starts.
Desktop uses it for local/server execution navigation and connection management;
it is an actionable control, not an empty-state description. Its presence does
not change a conversation's captured execution authority or replay any work.

Workspace editing still applies only to authorized directories. New directory
editing approvals disclose read, write, create and remove together: atomic file
replacement and temporary-file cleanup need the whole capability. Previously
admitted requests retain their frozen effects and expiry; incomplete editing access fails
before a transaction starts. Uncertain transactions enter recovery and cannot
be replayed as an ordinary failed call. Folder management groups grants by exact
canonical directory identity, and changing or removing that folder covers every
active Session grant contributing to it.

Tool approval resumes the original durable batch. The begin-execution contract
accepts only `callPresentation`; `resultPresentation` belongs to settlement and
is read back from the execution record. In the native admission transaction,
repeated calls compare immutable identity, input, descriptor, permission and the
original call presentation (including its absence), while preserving any settled
result. Terminal executions return their saved result without another invocation;
approved executions enter one invocation under the current lease. Ambiguous
effects retain the existing recovery review. Presentation changes after admission
never regenerate the original evidence. The RPC schema and generated bindings
enforce this split; the persisted activity format is unchanged.

The conversation distinguishes pending approval from approved work awaiting
continuation. If its owning turn has ended before continuation, the row shows
that it could not continue (or was stopped on cancellation), rather than inviting
another approval. This is a read projection, not a fabricated Tool failure or an
assertion that effects were undone. Completed operations and recovery review keep
their recorded states. Both live operation reads and reloaded history use the
owning turn, and disclosure keys remain stable as status or language changes.

The regression journey uses the real system service and a temporary filesystem:
an operation settles, the next requests approval, the native process is restarted,
and the original batch resumes. It checks successful and failed prior results,
absent presentation, approval and denial, exact preserved evidence, one physical
invocation per authorized operation, and the final reply. No live Provider or
installed Desktop run is required for this functional check.

Provider history is completed at the shared Session replay boundary used by
ordinary turns and ephemeral side queries. Compile canonical messages first, so
semantic checkpoint identities and cut sequences stay unchanged. Each retained
assistant tool batch must have a complete contiguous result block before the
next message. Preserve captured results; recover missing results only from the
exact Session/Turn/source-message/call/name/input execution and verify its content
digest. Keep original reasoning, Provider state and immutable resource evidence.
Complete batches require no additional execution or turn reads.

If no completed result exists, insert a request-only `tool_replay_status` result
that explicitly distinguishes unavailable output from tool completion. Approval
with zero invocation attempts can report not-started work; cancellation and
uncertain or missing executions cannot claim that effects were undone or absent.
Live side queries retain pending approval/in-progress states. These projections
never append canonical messages, settle executions, authorize or rerun historical
work. Ambiguous source provenance, mismatched identities and damaged results fail
closed. Interrupted old history therefore no longer makes every subsequent
request invalid merely because its original batch never published its results.

The history regression uses a strict local OpenAI-compatible request validator,
required DeepSeek reasoning replay, the real system service and a temporary file
effect. It covers a completed first operation followed by an approved but
uninvoked second operation, failed/cancelled/interrupted settlement, service
replacement and two successful subsequent turns in the same Session. Waiting
side queries and subsequent turns preserve canonical history and execution
records, and the file effect occurs only once. Separate evidence checks cover
partial results, reused call IDs, resources and semantic checkpoint boundaries.

## Editing Questions and Retained Effects

Primary user questions support inline editing through the existing trusted submit
surface. The browser sends edited text, a Session-scoped public row/cursor reference and
an opaque expected history revision, never execution identifiers or replacement
attachment bodies. Assistant resolves exactly one canonical message in the trusted
App read model, verifies the public reference and current revision, then passes
the original source message and latest-turn identities privately to native CAS.
Exact reads do not expand a whole turn or include neighboring/queued inputs.
Public history revisions contain only opaque disclosure identities. These
references locate records; they never grant authority. The revision depends on
submitted turns and history changes, so final assistant publication alone does
not invalidate an edit. Durable idempotency lookup precedes source resolution,
allowing an accepted edit to be retried after restart even when its source has
been superseded. Assistant reconstructs resource
references from the canonical source input; Runtime re-admits them against the
current model and resource evidence. Composer text and attachment drafts have
separate owners and are not cleared by editing. IME composition cannot submit;
Escape cancels, Shift+Enter inserts a line and Enter submits. Failed submissions
keep the draft and reuse the same admission identity for an unchanged request.
Drafts stay scoped to their Session even if a refresh removes the source row.
A stale source stays visible as an unsent editor with copy/cancel; a still-current
source requires an explicit review action before adopting a newer turn boundary.

Native admission validates the primary promoted user message, Session/principal,
unchanged attachments and exact latest submitted turn. Waiting, queued, running,
recovery and building-compaction work block editing. A finished response's final
message publication is not a new user turn and does not create an artificial edit
conflict. A new/edited question in another window changes the turn identity and
rejects the stale request. The same transaction admits the replacement input/job
and records an append-only `session.history.revised` event containing the removed
sequence/turn ranges and replacement turn identity. Generic event append cannot
write this reserved event. Repeated admission verifies both the canonical input
and original revision request; Assistant can recover its exact receipt after a
lost response, state-save failure or restart. There is no destructive message
rewrite or filesystem rollback in this transaction.

The native current-history window excludes revised ranges before pagination;
exact turn reads and explicit superseded-history reads retain original evidence.
Range reads use one read transaction and merge numeric intervals before filtering.
Old active summaries are retired atomically, and future compaction validates
boundaries against the current transcript, including gaps in durable sequence
numbers. Browser history paging must discard a previous revision's expanded rows.
Ordinary execution and ephemeral side queries use the same current replay owner.
A bounded Runtime notice preserves the fact that replaced turns' effects remain.
The Workspace Host additionally supplies neutral captured operation evidence:
exact source references, authorized file targets, and the latest durable
apply/undo/reapply/conflict status. It reuses original review and live permission
owners and checks access before and after projection. It never reads target
files or includes old instructions, file bodies, command arguments, native
preservation attributes or raw results. Old turn-only/revoked grants do not
authorize the replacement turn; inaccessible targets are withheld. Current file
state is always `not_checked`, even after a recorded success or undo. The
read-only `workspace_review_retained_operations` tool pages additional evidence
without running old tools or granting access. Compiler token estimates include
the Host evidence. Completed historical executions do not become new invocations;
unknown command/external effects require reconciliation before another attempt.
Prompt guidance alone is not semantic exactly-once execution. File creation,
baseline checks and native no-op detection remain the authoritative write guards;
an already matching target reports no write, while a different target on a stale
baseline conflicts. External exactly-once behavior requires the owning service's
idempotency or query/reconciliation support.

Successful answers expose the icon-only retry beside copy only when the current
canonical response admits regeneration; queued work and blocked effects do not
acquire replay authority from the footer. Eligible incomplete replies keep their
existing retry/continue notice and exact operation identity. A lazy, read-only replaced-conversation
viewer retains captured tools and change cards without changing the live reader
snapshot. File undo/reapply continues through the existing authorized change-set
review and transaction owner, with its original conflict and recovery checks.
The inline editor keeps the original row and bubble DOM, owns its real420/360ms
geometry transition, and exposes an optional original-operation disclosure without
automatic detail fetch or confirmation dialog. Plain text and known read-only
operations omit the consequence slogan. Retained changes, effectful/unknown tools
or incomplete history retain a short warning about effects not being undone.
Copy acknowledgement stays outside the footer in the existing themed portal:
90ms out,260ms check entry,1490ms restore start and160ms return, with a2200ms
floating notice and bounded removal. Only acknowledged clipboard writes show
success. Reply success uses “已复制回复”; question success stays in its icon,
while failure is still visible. Concurrent notices share a scoped stack; unmount cancels timers, and
both reduced-motion owners suppress choreography. Its textarea, buttons, focus states
and touch targets use the existing conversation design. Editing does not undo
file changes, commands or external effects. Replaced history
remains available even when an original change is no longer authorized for undo.
No whole-task rollback, cross-change-set bulk undo or automatic conflict merge is
promised by this feature. Functional acceptance uses temporary native stores,
local fixture providers and DOM tests; it does not require live inference or an
installed Desktop run. A separate isolated packaged macOS proof uses a local
controlled Provider and real native filesystem transactions to verify editing,
retained evidence reaching Provider requests, unchanged file content/mtime,
independent undo/reapply, later-edit conflicts, bilingual controls and restart.
It does not establish that every live model will avoid all semantic duplicates.

The exact Turn lookup and explicit regeneration admission use the same SQLite decision. It evaluates started operations against their frozen implementation and revision, including the settled child Turns for a bounded delegation. Free observations remain eligible even when a query times out. A metered lookup, attempted mutation, or unresolved external outcome blocks regeneration. A conditional operation may certify a no-op through one successful attempt with its exact declared JSON result. Looking up eligibility never executes the tools. Historical Host-owned public observations use their original admission evidence.

## Reading and Resources

Markdown uses a React AST with GFM, finite syntax highlighting and bounded
KaTeX MathML. Raw HTML and remote Markdown images are not loaded. Code copying
retains exact source bytes; tables own their horizontal scrolling.

Streamed and stored reasoning reuse that renderer with compact headings and block
spacing. Markdown whitespace applies to prose; fenced code retains its exact source
and independent scrolling/wrapping controls. Reasoning keeps the same bounded
viewport and reader-owned focus, selection, scroll position and follow policy.
No additional parser or execution/resource-delivery path is introduced.

Mermaid loads lazily in a separate asset and runs in an opaque-origin sandbox
with no same-origin permission or network access. Only the fixed diagram document
may be framed. Inline styling is confined to that document; the parent keeps its
strict CSP. Parent messages require the exact frame source, opaque origin and
per-job identity. Frames, listeners, timeouts and image object URLs are released.

Authorized image resources use their natural aspect ratio and one shared viewer.
Saving fetches bounded original bytes through an existing resource delivery,
verifies size and SHA-256, and releases the delivery. It neither captures the
screen nor re-encodes the image. Generation UI uses actual tool state only.

The conversation map navigates loaded user questions through the existing scroll
owner. It does not fetch history or take reading ownership away during streaming.
Unknown side effects keep existing retry restrictions, recovery revision CAS and
duplicate-submission protection. Manual confirmation remains an advanced action;
ordinary stopping does not demand an observation form.

Operation details read bounded captured evidence through their own read path.
They do not replay tools, reread target files, refresh the complete conversation
snapshot or wait behind snapshot mutations. Concurrent reads for the same exact
Session/reference share only the pending request. Summary enrichment reuses
turn/grant checks within one authorization pass and independently rechecks live
authority and immutable evidence before returning it. Adding a directory does
not discard unrelated cached detail bodies; lost permissions and protected
metadata still invalidate them.

Command rows include the sanitized captured command before expansion. Details
distinguish a disallowed program from a started process with a nonzero exit,
keep stdout/stderr separate and explain a completed process with no output.
Failed text changes can show a bounded intended change plan, which is distinct
from the historical applied diff. App-owned notices are localized; commands,
paths and file contents keep their original bytes.

## Live Process Visibility

The response's existing process owner opens by default while queued, running or
stopping, as soon as there is real process content. Reasoning, commentary and
tool summaries appear in chronological order without a second reasoning toggle.
Empty or whitespace-only text does not create a disclosure. Live tool groups
remain expanded through individual tool completion while the response continues;
captured output, diffs and other detail bodies still load only on reader intent.

Successful settlement folds an untouched process only when that same response
segment has visible answer text or a resource outside the process. Commentary
does not qualify as an answer. With no answer, or on failure, cancellation or
recovery, the recorded process stays available by default. Explicit reader
open/closed choices always win, including across locale changes and settlement.

Pointer, touch, focus, selection and wheel interaction within the process pin
the open view. Leaving the timeline's latest position protects a response that
was seen running, without expanding historical responses. These are presentation
decisions only; execution, authority and transcript identities are unchanged.
Under the Lunar presentation, reasoning uses a three-line inline preview and an explicit expand/collapse control. Expanded content grows in the conversation viewport; it does not create a second vertical scrolling surface. The following historical inner-scroll policy applies only to earlier readers: reasoning grew naturally up to a 240px bound. Upward input stops its
local following before the next delta; deliberate downward input at the bottom
resumes it. Programmatic scrolling does not count as reader interaction. The
existing timeline scroll owner continues to own the outer viewport.

The focused browser acceptance lives in
`apps/desktop/acceptance/live-process/inspect.mjs`. It uses the real timeline and
Host CSP with local fixtures, not Provider calls or installed Desktop execution.

## Truthful Statistics

The top-level process summary separates live activity from recorded outcomes.
Running model, tool and waiting states use their existing leading activity icons.
Settled summaries show the localized outcome and valid durable elapsed time,
with a trailing disclosure arrow only when recorded content exists. The final
process-part type does not choose a completed icon. Missing timing remains absent;
failed, stopped, recovery-required and unknown states never become success.
The same disclosure owner preserves focus, explicit reader choices and nested
details through settlement and locale changes. See external implementation1866
and completion1867 for the scoped browser evidence and full-suite limitations.

A session-scoped native query replaces per-turn Provider-invocation RPC reads; it
requires exactly one Session or Turn scope and preserves the original turn query.

Operation statistics cover durable Provider invocations across the session, including
paid work later replaced by history edits. Physical invocation IDs deduplicate
updates; genuine retries remain separate. The same session also includes numerical
accounting for independent verification, side queries, compression, image descriptions/analysis
and composer predictions. These calls keep physical IDs and bounded numeric/identity
events, including usage snapshots before failures and unknown usage after interruption.
Their ephemeral prompts/answers never enter this ledger. Call snapshots replace older
snapshots; they are not summed. Child sessions remain separately scoped.
Frozen execution bindings identify each
protocol. Only safe numerical projections reach the UI; raw metadata and request
IDs stay inside their existing owners. Missing reports remain absent and explicit
zero remains zero. No persistence table, polling endpoint or renderer counter is added.

Checkpoints retain provider-native usage. The shared Provider projection makes
input inclusive of cache and output inclusive of reasoning: OpenAI already includes
both; Anthropic input adds its separate cache-read/write buckets; Gemini output adds
its separate thoughts count. Older OpenAI checkpoint metadata supplies standard
cached/reasoning details. Custom protocols can contribute explicit inclusive input/output reports without
provider-specific subset adjustment. Invalid values and contradictory subsets never
produce invented breakdowns. The session total sums input and output
only for calls reporting both. A partially reported input/output pair suppresses the
grand total so it cannot contradict the visible input/output sums. The UI shows cumulative
recorded figures without per-call coverage subtitles; coverage remains accounting evidence.
Historical calls without recorded accounting cannot be reconstructed. Cache hit uses
all reported input only when all those calls report cache-read counts, and a partial
hit never rounds to 100%. The UI nests cache under input and reasoning under output.
These are token counts, not a monetary cost calculation.
The auxiliary ledger reports session usage; it does not add auxiliary-call budget
enforcement to Objective admission. That admission retains its existing primary-turn
budget owner.

Complete responses use the existing fenced immutable checkpoints. Persistent TTFT
and decode timing stay paired with their own invocation; request wall time includes
waiting. Compaction and transcript pagination do not rewrite historical usage.

Current context follows dsh's provider-anchor plus surface-delta approach. The latest
visible completed invocation in the current Turn/binding anchors total input to its
API report (or the captured estimate when no report exists). A signed estimate of
canonical message growth/compaction updates that anchor. Messages admitted during
the request count as new context; prior summary evidence is reconstructed for the
baseline. Pruned/invalid epochs or replaced anchors suppress the meter instead of
breaking the conversation or reusing another model's sample. This is still an
estimate: request preparation, image transformation, tokenization and concurrent
admission can differ from the canonical text surface. Component estimates are not
rescaled to pretend to be exact allocations of reported input. No Provider call,
file reread or tool replay is performed. Following dsh, percentages have no prefix;
expanded current totals and component estimates use `~`. Reported cumulative usage
does not use `~`.

Settled direct file changes share one display entry per Turn and actual workspace
root, using a Host-issued opaque grouping reference. Filename and edit count replace
repeated generic titles. The reader retains each original immutable review and
undo reference, newest first; it does not merge transactions, synthesize a net diff,
or perform an aggregate undo. Same-named folders, missing scope evidence, pending
proposals and failures are never silently merged. File lists respect existing
bounds and do not claim a complete count when truncated. Detail reads remain lazy
and pass through existing authority checks. This is a presentation grouping of the
admitted transcript page, not a new filesystem scan or complete-session change log.

## Optional next-message suggestions

The General settings page exposes an explicit, persisted `composerPredictions`
opt-in, absent/false by default. Enabling it makes an additional call to the
current model after a newly observed successful individual-chat response. Opening
or reloading completed history never schedules a prediction. Groups are excluded;
a member response is not the group's next-question boundary.

Suggestions appear as ghost text inside the empty native textarea, using its font,
position and existing height. Focused fine-pointer UI shows a quiet Tab action;
coarse-pointer UI shows a 44px adoption target. Tab adopts an editable draft,
Escape dismisses, and Enter retains its existing send behavior. Predictions never
count as draft content. Native composition and key code 229 bypass shortcuts;
typing, attachments, navigation, visibility loss and settings overlays suppress
or cancel advisory work. Clearing text never revives a dismissed suggestion.
There is no loading indicator or user-facing error for an absent prediction.

Changing the intended assistant in the same individual chat keeps its live
suggestion and any pending request for the same completed response. The
prediction can explicitly mark its text as dependent on the previous
assistant's own execution state. The UI presents that suggestion only while
the intended assistant matches the source assistant. The marker is advisory.
Selection alone never starts a prediction or changes a user-owned draft.

Assistant resolves the public session/operation identity to its private tracked
turn and requires successful completion and the saved opt-in. Host owns one
shared, cancelable ephemeral request per session/turn, with a bounded cache and
no automatic retry. The UI borrows the existing event subscription and uses its
own completion/admission observation; prediction HTTP calls bypass the mutation
queue and never refresh or replace the canonical snapshot. Host constructs and
disposes the prediction controller; Shell borrows it.

The Host reads up to 64 recent canonical messages, selects bounded user/final
assistant text (up to 12 excerpts and 6KB), and skips resources, commentary,
reasoning and tool payloads. It uses existing Provider adapters with no tool
registry, memory lookup, resource delivery or Agent loop. A 10s deadline, bounded
output and declared low/disabled reasoning choices constrain the optional call;
model input/context limits are checked conservatively. Invalid/overlong output,
Provider errors or stale source/configuration yield no suggestion. Safe reported
usage is returned separately and recorded as its own physical call in session statistics;
it never changes the completed turn's immutable checkpoint or context anchor.
This is not durable conversation content or a new execution/permission grant.

Before and after inference and before publishing cached results, Host checks
canonical history, the latest successful turn, unscoped agent-session ownership,
and current endpoint/config revisions. Late results cannot replace user text or
appear in a different conversation. Group-level suggestions need a separate
round-completion/context contract; per-member inference is intentionally absent.

## Results reader and background attention

An optional results reader opens admitted resources and workspace changes from the
loaded conversation. It sits beside the chat on wide windows and becomes one
focused reading page at 1100px and below. Opening it keeps the conversation and
composer mounted; switching conversation clears its selection. Existing media
and exact workspace review/apply/undo owners remain authoritative. A saved file
preview explicitly describes its saved version, not the current filesystem.

An open grouped review retains its mounted transaction and captured conflict
detail when a newer snapshot moves that transaction into an explicit conflict
entry. This continuity uses only the latest admitted same-session/root summary;
removed evidence is not retained and current access changes still reset the
preview. Closing or selecting another result clears that temporary history.
Transcript grouping and exact read/mutation authority remain unchanged.

Text previews reuse scoped immutable delivery grants. Document/artifact/file/log/
patch resources with plain text, Markdown, JSON, CSV, diff or HTML MIME types are capped
at 256 KiB, fetched only when opened, bounded and SHA-256 checked before rendering.
Markdown uses the existing safe renderer. HTML is displayed as escaped source;
HTTP delivery uses a plain-text content type. HTML/PDF execution and arbitrary file
paths are outside this reader. Closing, replacing or switching releases leases.

Desktop displays unread attention for background replies, approvals, failures and
recovery. Only exact durable operation/closed-round evidence produces it; stream
closure is not completion. Group completion is summarized once per round rather
than once per member. State is scoped to Host, connection generation and target;
viewing the focused conversation clears it. Historical stream cursors and exact
notice identities own replay suppression, independent of remote clock skew.
Concurrent snapshot refreshes do not erase queued attention frames; true stream
gaps still recover through canonical snapshots.

Native background notifications are optional and off by default in General
settings. They contain generic localized status, no conversation text. The main
process owns their lifecycle and accepts only the owned main frame. Repeated
outcomes are deduplicated; a newer notice replaces the older one for that target.
Click navigation checks current connection generation and never restarts work.
This is running-client attention, not a persistent cross-device notification inbox.


## Recorded response model (2026-11-14)

Reply footers show the exact model ID projected from that turn's immutable
execution binding only when its digest matches the source message. The shared
transcript/process projection carries this optional display value through both
history and operation reads; it adds no request or credential/configuration data.
Missing or mismatched evidence remains blank, and changing the current model
selector does not relabel old replies. Latest-response actions remain visible;
historical actions retain hover/focus disclosure. Trailing background context
records do not hide the latest response footer.
