# Automatic conversation titles

New ordinary conversations receive a provisional first-input title immediately
and one background AI naming attempt after their first user turn is durably
admitted. This never waits for, blocks or participates in the main agent loop.
Use the existing global lightweight model when explicitly selected; otherwise use
the admitted turn's frozen conversation endpoint. No title-specific setting,
automatic provider fallback or recurring renaming is introduced.

## Ownership and durable admission

App's optional acknowledged-submission observer passes only the durable
session/input/turn/job reference to the Host. The Host owns the background queue,
provider request, cancellation and disposal. Assistant Surface publishes an
ordinary `readHome` invalidation after an acknowledged title change. Switching
conversations does not redirect or cancel the original conversation's result.

Storage's core session port exposes `claimSessionTitle` and `finishSessionTitle`.
System Service stores title source and attempt identity in its existing versioned
`config_entry` storage, in the same SQLite transaction as session title changes.
There is no new database schema, JS database writer, package or dependency.

- New derived or untitled sessions are explicitly marked `fallback`. Explicit
  titles and every manual rename are marked `user`, even when the text is
  unchanged. Old sessions without title metadata cannot claim naming.
- Only an active, unscoped agent session's first ordinary interactive user turn
  can claim. Group/child sessions, regeneration, background work and already
  edited histories are excluded. Native admission checks exact input/turn scope.
- Persist the unique operation claim before any network dispatch. A failed,
  cancelled or abandoned attempt cannot acquire a second claim, including after
  restart. Duplicate observations coalesce locally; SQLite remains authoritative.
- Completion requires the original pending operation, fallback source, session
  revision, active lifecycle, input digest and unchanged history revision count.
  User rename/archive/history editing therefore rejects late results. Local
  cancellation on rename/archive is an optimization, not the authority check.
- Automatic title changes advance the session revision but preserve its activity
  timestamp. They cannot reorder sidebar history. Manual rename keeps its existing
  activity semantics.

## Model request and fallback

Send only user-visible text from the first admitted input and bounded attachment
kind/media type metadata. Never read resource bytes, transcript history, private
memory, tool output or workspace files. Bound text to 6,000 UTF-8 bytes, retaining
one third from the beginning and two thirds from the end on Unicode boundaries.
The full original user message is unchanged. Input is explicitly untrusted data.

The request asks for one plain-text title in a JSON object, in the user's language,
aiming for 10–20 Chinese characters or 3–7 English words. Validate the response:
normal stop, no tool/resource output, exactly one string field, at most 80 Unicode
code points, no control/bidi characters or code fence. Remove terminal sentence
punctuation. Invalid, incomplete, empty, failed or timed-out output retains the
provisional title without adding UI error decoration.

Use the lowest supported reasoning option and existing route/model output policy;
do not restore a tiny fixed output-token budget that can exhaust reasoning before
the title. Fit declared input/context capacity conservatively and retain separate
15-second cancellation and bounded output observation. Two concurrent requests
and at most 32 locally pending sessions bound this optional work; excess work is
not scheduled. There is no persistent background replay queue.

For an attachment-only conversation, keep a deterministic localized image/file
title without a model request. A selected but unavailable lightweight endpoint
does not silently send data to another provider. Existing accounted provider
streaming records physical title requests as `session_title` usage for the same
session/turn; they never enter main replay or its context-token calculation.

## Acceptance and scope

Tests use isolated real SQLite storage, local HTTP provider fixtures and the real
Host/Surface adapter. They cover all three supported HTTP text protocols, routing,
minimal reasoning, accounting, long Unicode input, timeout/failure, duplicate and
restart admission, manual same-text rename, exact input/history/lifecycle fences,
attachment-only handling, bounded concurrency and conversation switching. Renderer
coverage retains row/answer/textarea nodes, list order, input draft and focus while
the canonical title changes.

This is ordinary conversation naming, not group naming, historic title backfill,
live-provider title-quality acceptance or a new visual design. Native/backend
changes require a Desktop main-process restart; renderer HMR is insufficient.
Implementation and exact gate evidence are recorded in external implementation
1986. Prior 1985 statements that automatic titles were absent remain historical.


## Final verification

The fresh complete closure gate passed with exit 0 and `wanex verify passed` in
`/tmp/wanex-title-verify-closure.log`. It includes Runtime802 plus its existing
skip, Host740, App244, Assistant188, UI964, TUI144, Desktop321, Storage119,
Rust249, Eval64, SDK API/release, four consumers, packaged Server, installed TUI
and compiled SDK determinism. Packaged Server acceptance verifies the generated
title through actual remote `readHome`, alongside its original workspace checks.
All 3,012 frozen source/test/config/API files match exactly after the run; see
`target/automatic-titles/final-source-verification.json`. The installed same-version
pnpm11.17.0 JavaScript CLI was used because of the pre-existing native-launcher
nested-script issue; this work does not repair that launcher. All provider calls
used local fixtures. Live model title quality remains unclaimed.
