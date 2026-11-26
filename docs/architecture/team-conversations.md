# Team conversations

A group brings reusable assistants together around a public task. Settings defines
an assistant; a membership references its stable ID and version. Each membership
has a newly provisioned, team-scoped agent Session. Reusing an assistant in another
group imports no private execution history. See
[assistant-library-and-memory.md](assistant-library-and-memory.md) for versioning,
directory projects, memory and request evidence.

## Ownership and admission

Protocol and native storage provide atomic provisioning of a conversation, its
initial participants and isolated Sessions. Source Config revision conditions are
checked in the same transaction. Failed creation leaves no partially created group
or Session. Exact retries reuse the admitted membership and cannot reset a later
coordinator change. The product creates groups with two to eight explicitly chosen
assistants; generic storage can still represent groups after members leave.

Assistant Host supplies the user identity, selected assistant versions and model
preferences. Native provisioning fences duplicate live identities/names, Session
scope and member capacity. Ordinary recent/archived chats filter scoped Sessions
before applying limits. The UI accepts assistant references and no longer attaches
existing chats or saves inline member templates.

The Host chooses each new execution's assistant revision before model preparation.
The immutable selection, instructions and memory usage become admission evidence.
Recovery retains these versions. Current profile summaries are separate from saved
reply author snapshots, so renaming an assistant does not rewrite historical names.

## Context and authority

An execution has its own private history plus eight bounded, attributed recent
public messages before its frozen source boundary. Truncated excerpts are labelled.
`team_read_history` can page older public context or retrieve a long message in
bounded Unicode-safe chunks. Message revisions, group identity, source boundary,
member state and live group access are checked. It cannot read another member's
private transcript or a future public message.

The original execution binding, permission ceiling, live revocation, approval and
recovery owners remain authoritative. A fresh member admission may provision its
ordinary Host-owned task directory. Delegated children inherit the actual authority
ceiling. Read-only file preferences exclude writing/delegation tools and restrict
folder requests to read access. A separately opted-in memory proposal may write
pending application metadata; it grants no workspace authority.

A coordinator's admitted delegation roster is reconstructed from its frozen tool
schema. Adding members cannot widen running work. Stop or resolve a member's active
or recovery work before removing it. File edits retain the existing baselines,
conflict detection and approvals. Group agreement is not authorization and stopping
never promises rollback of completed or unknown effects.

## Collaboration and UI

Discussion is the creation default. A compact recipient selector targets all active
members or one exact member ID; a removed/paused target blocks sending until the
user selects again. It never silently broadens a targeted request to everyone.
Each targeted member has one finite opportunity to reply/pass. Replies do not
recursively trigger another round. Coordinated mode exposes an explicit coordinator
choice among the selected assistants. The coordinator may delegate bounded tasks
and synthesize one public response. Existing budgets, dependencies and durable
routing apply.

A single group timeline owns scrolling. Public messages, current member work,
streaming, operation details and final replies use leaf renderers, without nested
private chat containers. The work is associated with its exact public source and
reply. Approvals and recovery remain discoverable outside process disclosure.
Empty approval reviews do not render a card. Historical public replies retain their
versioned identity and request-memory evidence; old execution details load on
explicit disclosure instead of being refetched with every group refresh.
The generic Team projection excludes private Session handles. The authenticated
Host detail projection supplies isolated member execution references for validated
activity reads; historical resources use the exact saved reply's execution.

Stop-round fences queued deliveries and exact child turns. Stop-member targets its
displayed operation. A next-round draft is allowed while work runs; this does not
promise live group steering or queued follow-ups. In-app navigation retains draft,
recipient and unchanged retry identity. Reload persistence is not promised for
unsent group drafts.

Token events are independently buffered by Session, operation and attempt. They do
not cause per-token snapshot reads. Event gaps force canonical reconciliation;
stale reads cannot consume the only completion invalidation. Language, theme and
reader choices remain presentation state.

## Verification

Native and local-Provider tests exercise stable profile versions, atomic creation,
concurrent membership, isolated Sessions, actual model/role selection, public/full
history, private-history exclusion, read-only tools, delegation, stop and restart.
Memory/project tests cover scope, confirmed-only recall, source suppression,
concurrent replacement, frozen request evidence and live unlink/forget checks.

`scripts/prove-team-desktop.mjs` runs actual Electron using an isolated profile and
local streaming Provider. The journey creates assistants through Settings and
inline group creation, links a controlled selected project, manages real knowledge,
observes streaming, approves a folder request, stops work, verifies a controlled
failure, targets a discussion member and restarts Electron to inspect persistence.
It saves screenshots and a receipt under `target/team-desktop-proof` and checks
owned-process cleanup. It does not use production chats, paid Provider calls or
certify a packaged distribution or external model quality.

## Mention receipts and Surface validation

Text parts may carry `mentions` with exact text offsets and participant identity.
Both `submitTeamRound` receipts and `readTeamConversation` pages retain this
metadata. Surface validation reuses the Team mention normalizer; invalid ranges,
name mismatches and overlaps are rejected. The Host remains responsible for active
membership and recipient authorization. Client read failure is not evidence that
admission failed and must never trigger automatic resubmission.

The local-provider integration exercises the serialized Host Surface client for
submission and history in both discussion and coordinated modes, and requires
successful replies from the selected members. Shell-only tests do not cover this
boundary. A known invalid-response error is localized once in the selected group's
unavailable view; duplicate action/banner/composer feedback is suppressed only for
the same failure. Unknown diagnostic details remain available. Drafts survive a
read failure and recovery does not replay admission.

## Interrupted member turns

An abandoned provider response can finish a group delivery when its exact failed
job has no lease, its text response has no checkpoint to resume, and the stored
tool and media evidence has no unresolved effects. The native transaction retains
the original provider error and execution records, and creates the same Team
outcome job used for other terminal member turns. Native startup checks existing
dispatched deliveries for the same condition. Recovery never submits another
message or calls the provider.

A member awaiting review can still have an open round. The UI matches member work
to the original message and recipient before showing the review state. An open
round with only suspended members does not present active spinners or a redundant
stop command. Existing recovery items offer the decisions the runtime has actually
authorized. Ending tool recovery schedules group settlement; retrying an approved
step stays in the same member turn. The composer unlocks when the durable round
closes.

An unsuccessful delivery with an admitted child turn retains an exact execution
reference on its history page, even when it has no public reply. The interrupted member reply stays below its original message. It restores saved
content using the existing exact execution reader on visibility and keeps the
process collapsed by default. Reading history does not replay execution.

An explicit continuation on a settled failed delivery submits a new round linked
to the original user message. The Host checks the delivery, member Session,
terminal turn, and closed round, and derives the recipient and submission key
from that evidence. The original task is passed to the member in their existing
Session, which retains completed steps and current permission checks. Even a
coordinator receives this through the direct route. Concurrent retries reuse the
same submission. The previous reply remains visible and a sent continuation
links back to it. Open recovery remains with the pre-existing recovery actions.
Text entered in the composer follows the ordinary group routing rules.

## Discussion turn-taking

New multi-member discussion turns default to finite sequential delivery. The
composer accepts ordinary text and exact member mentions. Natural-language
interpretation distinguishes independent answers and requests specifying who
should speak before whom. Interpretation has a short deadline and uses the
configured lightweight endpoint, or the global default if lightweight is
unset. Missing or invalid interpretation falls back to sequential delivery.
Exact targets bound the classifier's recipient scope. A request targeting
one member goes straight to the member. The resolved style and order are
recorded at admission, and an admitted retry uses the same routing evidence.

For a sequential route, each dispatch after the first names its preceding
delivery. Scheduler eligibility depends on the exact predecessor, and a
separate discussion or private session cannot satisfy that dependency.
Ordered review requires a published predecessor reply. If the predecessor
terminates without one, the same native transaction settles downstream
deliveries and records the missing prerequisite. Recoverable runs continue
through the existing controls. No terminal operation is replayed automatically.

The Host admits each next speaker with earlier published replies from its own
chain. Only those exact public messages extend the usual source-time history
boundary. Bounded excerpts can be expanded through authorized exact history
reads. Independent deliveries retain the source-time history boundary.

## Group memory from user instructions

Normal group admission supplies the source and author for a scoped memory.
The Host recognizes explicit, self-contained instructions in Chinese and English.
A new save writes its current record and revision through the existing memory
store. The submit receipt carries the exact record identity and revision for a
composer acknowledgment and revision-checked undo. Exact message retries and
recovery continuations carry no new memory authority. Later rounds select
relevant saved entries through the existing request-evidence path.

Assistant proposals remain pending. Identical normalized text converges on one
proposal identity. A self-contained user instruction with matching text may
settle the corresponding candidate in the save transaction. The group details
show candidates for review and saved records with their source. The message
menu opens a scoped editor for intentional manual selection.

## Speaking order and reading position

Initial members appear in creation order and later members follow in join order.
A roster-order request such as counting off uses the roster (or the addressed
members) without rotating the first speaker. Named dependencies can choose a
different sequence. The Host tells each serial speaker their one-based position
from the admitted targets, including when ordinary discussion rotates the lead.

The group timeline gives each delivery a stable location under its source.
Its streaming activity and published answer use that same location, also when
independent members finish out of order. Earlier pages explicitly loaded by the
reader survive overlapping refreshes. While reading history, the group viewport
uses browser scroll anchoring; following the latest reply remains explicit.
