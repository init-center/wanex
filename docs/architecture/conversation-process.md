# Conversation Process Entry

One response segment owns one ProcessSummary during execution and settlement.
Its current label reflects waiting, reasoning, tools, approval, cancellation or
the durable terminal result/elapsed time. Do not add a disclosure per Provider
invocation or reasoning block. Empty waiting states have status, not an empty
expand button. Unknown historical timing remains unknown.

OrderedProcess preserves reasoning, commentary, semantic tool groups and applied
compaction in their original order. Reasoning renders content only; only the
actual current stream key is busy, and admitted tool/approval state takes
precedence over stale stream phase. Tool identity, details, results and group
controls remain unchanged. Final answer and its bound message actions stay out
of the process disclosure. Guidance still creates chronological response segments.

ProcessSummary owns reader open/closed choice with functional updates. Explicit
choice survives updates and settlement; attention defaults open only without a
reader choice. Inner tool components remain mounted. Reasoning components retain
their reading state but hide the inner viewport while collapsed, avoiding hidden
geometry clamping its saved position. Reveal restores manual position or follows
the newest reasoning only when that reader was following.

Normal progress belongs to this entry, not a second feedback spinner. Existing
slow-response hints, errors/recovery messages and reply-bound retry remain intact.
The entry has an explicit accessible name, expanded state and controlled region;
status announcements and reduced-motion behavior are preserved.

## Live Elapsed Time

During active execution, a small ProcessElapsed child shows total response
elapsed time after the first second. It uses the admitted submission createdAt,
not a fabricated reasoning-phase start. Phase transitions, tools, approval waits
and stream promotion do not reset it. A phase label such as Thinking remains
separate from the elapsed suffix; the suffix is not a pure reasoning duration.

The visible-document one-second timer recomputes Date.now-createdAt, never adds
one to a tick counter. Visibility restoration catches up immediately; suspended
browser timers catch up on their next tick. Hidden documents, settled states
and unmounted entries release intervals/listeners. This is local presentation,
not backend polling. Only the elapsed child rerenders on a tick.

Missing/invalid timestamps omit the clock. Future timestamps do not manufacture
positive elapsed time. Live client-clock estimates are replaced by the exact
finishedAt-createdAt at settlement; unknown final timing never freezes the last
live tick as evidence. Preserve the existing final elapsed formatting.

The timer is an accessible non-live sibling of phase status, with tabular digits.
It never renames the disclosure or causes per-second status announcements.
Reference: read-only installed Codex26.1013.31256 CG/P7e and task-elapsed-time
components in app.asar, not an assumption about all Codex versions. Wanex's
submission-time evidence is distinct from Codex's startedAtMs field.

This is UI state only. No change to Provider invocations, native authority,
tool execution, recovery, replay fences, durable timing or persistent schema.
Regressions cover multiple reasoning/tool cycles, stream promotion, reader
choice/read position, tool details, attention, slow responses and bound retries.

## Typed Operation Details

Semantic activity summaries stay small and durable. Rich bodies are a separate
application-owned read-only projection, not another tool invocation or arbitrary
JSON dump. History and current-operation rows preserve the explicit source
message identity needed to build an opaque per-call detail reference. The Host
verifies Session/Turn/source/call/name and rejects evidence changed during a read.
A reference identifies evidence; it grants no access.

Known owners project captured file text, ordered directory entries, structured
command/output/exit/duration, canonical image resource identity, historical
before/after change previews and safe failure/recovery notices. Unknown tools
keep admitted metadata. Do not infer capabilities from tool names, reread current
files as historical output, or expose instruction/context payloads and raw errors.
Common command credentials are redacted conservatively; this is not a general
secret scanner. A renderer does not imply a new Shell or browser capability.

File evidence checks the original Workspace generation, all frozen inheritance
ceilings, current authority/directory identity and applicable live grants before
and after projection. Change previews reuse existing review reads but expose
only status/files/count. Approve/apply/undo retain their separate owners. Image
preview/enlargement uses Session-scoped resource delivery with lease cleanup,
never a file path or arbitrary URL supplied in a detail block.

The typed DTO rejects unknown blocks/fields and has UTF-8/entry/block/total-byte
budgets. Shortened text/commands/diffs and omitted files/groups are explicit.
Code and logs are inert text with exact copying, never parsed as Markdown/HTML.
Inner code overflow is bounded and cannot expand Radix's min-content wrapper.

Only an actually visible open operation loads details. Collapse, unmount, known
access changes and Session replacement invalidate late responses and release
image deliveries. Reader open choices survive single-to-group updates without
remounting. Error retry repeats only the detail read. Already delivered data is
not retroactively erased by Host revocation; every subsequent read is checked.
Plans, approvals, questions, compaction and recovery keep dedicated surfaces.
