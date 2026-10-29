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
