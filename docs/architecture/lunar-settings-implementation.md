# Lunar settings and capability implementation

This is the current implementation ledger for the rebuilt Lunar design. Passing
one work package is not completion of the whole design. Production changes follow
protocol/storage/runtime before Host/application/UI, with no compatibility aliases
or duplicate authority. Preserve frozen Turn bindings and all existing local work.

## Decisions

- A group does not use user memory by default. Its details may enable it; each
  assistant's user-memory policy remains an additional restriction. Private
  assistant memories never become shared group memory.
- Check existing project Skill imports read-only before removing their owner.
  None are known to exist. If records exist, preserve them and report their actual
  scope rather than promoting them to personal Skills or deleting their files.
- Folder association and execution authorization remain separate. Git is a folder
  capability. Memory/Skills reuse exact authorized folder identity.
- Global defaults apply to new conversations; existing conversations and admitted
  Turns retain their own bindings. No silent provider fallback.
- The approved standalone HTML owns visual design. Its toast-only demos require
  real application behavior, not fabricated success.

## Work packages

| Package | Implementation | Required acceptance | State |
| --- | --- | --- | --- |
| A: group mentions | Per-occurrence ID/range binding, edit invalidation, canonical persisted mention evidence, active-member validation, keyboard/IME and safe submit | Duplicate names, manual names, selection/edit/paste, stale membership, payload, retry identity, history highlight, desktop/narrow CSP renderer | Implemented and bounded acceptance passed |
| B: folders | Audit conversation grants/group knowledge/Coding/Skills; one Host-owned folder identity; migrate links and folder knowledge; retire old project APIs | Identity replacement, missing folder, unlink, multiple roots, no grant expansion, restart and data mapping | Implemented; final full gate passed |
| E1: connections | Independent connection lifecycle including zero models; merge discovery into endpoints, preserve overrides and enabled state; typed credential/discovery failures | No-model connection, same IDs on different connections, refresh failure, credential replacement, disconnect references | Implemented; final full gate and bounded renderer acceptance passed |
| E2: capabilities | Separate catalog facts/user overrides/effective adapter support; exact provider/model/protocol resolution and cache; unknown state and actual reasoning options | Catalog refresh/override/reset, unsupported protocol, unknown custom model, parameter serialization | Implemented; final full gate and bounded renderer acceptance passed |
| E3: purposes | One application resolver for default/vision/generation/lightweight; freeze selected routes; preserve session selection; account auxiliary calls | All selection priorities, invalid route, current Turn isolation, auxiliary failure isolation, no duplicate usage | Implemented; final full gate and bounded renderer acceptance passed |
| Vision | Reuse descriptor and image_analyze; include current question, multi-image identity, separate generic/question caches, detect partial/failed results; exact upload destination | Direct/helper/unconfigured paths, follow-up, cache/invalidation, abort/truncation, history/restart/session isolation | Implemented; final full gate and bounded renderer acceptance passed |
| Images | Reuse media runtime; add Responses image-generation adapter; preserve inputs/results/operation linkage and exact execution path | Generate/edit/multi-image, accepted-but-unknown result, abort/restart, deduplication, resource/usage persistence | Implemented; final full gate and bounded renderer acceptance passed |
| C: memory | User scope; isolated assistant/group/folder scopes; settings/confirmation/source/CAS; unified retrieval and usage evidence; group opt-in | Unconfirmed exclusion, ignore dedup, scope restrictions, switches, replacement/conflict/forget and restart | Implemented; final full gate and bounded renderer acceptance passed |
| D: Skills | Personal/builtin/folder sources; authorized .agents/.claude discovery and dedup; source+assistant policy; shared Coding lazy loading | Same-name sources, links/outside roots, folder changes, enable/disable, source version and lazy activation | Implemented; final full gate and bounded renderer acceptance passed |
| F/G: UI and cleanup | Assistant-owned choices, no conversation permanent-delete UI, object-specific remove confirmation, move AGENTS history to docs | Actual dialogs/actions, empty/loading/error/invalid states, keyboard/touch, 390px, motion/reduce, all affected package checks | Implemented; final full gate and bounded renderer acceptance passed |

## Acceptance and cleanup

Each package records code/test paths, exact commands/results and limitations here.
Use deterministic protocol/integration tests and headless real-CSP renderer checks;
hidden Electron only for actual Desktop boundaries. Real-provider quality checks
are separate from fixture acceptance. Never replay old effects, mutate the user's
profile, launch foreground windows or claim a mock proves live model behavior.

Data migration is explicit and restart-safe. Remove old live readers after migration,
not old execution evidence. No broad UI labels for implementation details. Failed
writes retain drafts; acknowledged writes with failed readback retry reads only.

## A/B foundation evidence

- Group mention parsing/UI tests pass 9/8; Host local-provider/native-store
  integration passes 2, Team passes 39, and the focused native multi-recipient
  routing test passes 1. Exact coordinator-only retries retain the admitted lead.
- Assistant/Host/UI full suites pass 189/700/1008. An earlier concurrent UI run
  timed out closing an unchanged Select; the sequential full rerun passed.
- Real-CSP headless renderer: target/lunar-settings/group-mentions/evidence.json
  covers 1440px English, 390px Chinese and 390px dark/reduced motion, with no
  external requests or browser errors. Screenshots were visually reviewed.
- target/lunar-settings/folders/member-terminal.json covers nine configurations
  and two motion paths, including unlink CAS/failure/cancel/focus, source draft
  retention and surrounding member/terminal regression. The canonical group
  contracts now use folder/folderId; association creates no grant.
- The shared catalog deliberately retains version-one durable directory/link
  schemas and opaque IDs. There is one catalog, no parallel project API and no
  rewrite of frozen memory/Skill evidence. C/D own their remaining scope changes.
- SDK API reports pass 31; public-contract audit reports zero failures. UI,
  Assistant, Host, Team and Desktop checks pass. Generation and root lint pass.
  No full-workspace/native-foreground/live-provider/user-store-write acceptance
  or commit/push is claimed. Driver setup failures are retained in task outputs.

## Continuing implementation evidence

- E now has a CAS connection catalog independent of endpoints, an inventory per
  connection, catalog/override/effective capabilities, seven presets and four
  global model purposes. Current provider-focused suites passed 102 Host and 23
  App tests before the subsequent C/D edits; they must be repeated at freeze.
- Runtime image suites pass 23 including 13 Responses image-adapter cases. Native
  `image_question_provenance` passes the ordered-input/question/session rejection
  test. No live-provider claim. Generic descriptions keep their one-image cache;
  question-aware multi-image answers have a distinct provenance cause and key.
- C user-memory actual local-provider/native-store integration passes through
  discovery, confirmation, injection and restart. Group fixtures expecting private
  assistant recall are being corrected to the approved isolation requirement.
- D folder-library and actual execution suites pass 5. Discovery prefers
  `.agents/skills` and supports `.claude/skills`; frozen workspace activations keep
  exact evidence. Personal import remains immutable; folder sources are read-only
  with durable independent switches. UI source grouping/new-skill drafts and
  revocation/security paths still need final acceptance.
- Current log files live under `/tmp/wanex-*`; failed runs remain diagnostic
  evidence. No phase completion, full-design, native-foreground or commit/push
  claim is made by this intermediate ledger update.

## Consolidation before the final gate

The old Host `saveProvider`/`refreshReasoning` writers and the independent media
configuration handle have been removed. Connection discovery returns its own
reasoning evidence directly into the inventory; there is no second transient
capability cache. Trusted TUI/CLI endpoint bootstrap remains a separate real
composition consumer; execution-wire tests now explicitly seed their fixtures
without invoking a production compatibility API. New connection tests cover
provider withdrawal, manual overrides, selection notices through restart,
concurrent refresh and credential/selection races. The README uses the new flow.

Current actual-CSP model acceptance covers four width/theme/language/motion
configurations, five source geometry comparisons and twenty captures, including
advanced capability payloads, failed writes/draft retention and the Responses
image method. These are controlled renderer results, not a live upstream claim.
Group memory has an actual default-off switch and exact group/revision payload
acceptance across nine configurations. Its embedded list/add controls share the
memory owner; add placeholders now name user/group/folder scope accurately.

The first full gates exposed stale tests and a real image-cache defect: a
question-aware image answer was followed by a redundant generic description call
when projected as history. History now reuses its exact cached question answer
without reissuing a historical question or changing canonical messages. Runtime
Skill fixtures now exercise `.agents/skills` and `.claude/skills`. Public App
model types belong to the existing types entry point, preserving the root
contract audit.

An automatic AI-title subsystem is outside the existing application behavior:
conversation titles still derive from the first input. The lightweight purpose
currently powers summaries and next-question suggestions; its copy does not
promise automatic titles. A future title feature requires an explicit lifecycle,
rename CAS and accounted requests rather than extra work hidden inside Settings.
No built-in Skill artifacts were invented: the built-in group renders only
actual provided built-in sources. Existing unexpected project imports are retained
and reported without promotion or file deletion.

## Final renderer corrections and frozen verification

The last stale Eval configuration call now uses connect/inventory/configure, with
its original one-image/four-conversation-request and linked-Turn assertions. The
focused Eval scenario passes. The old Host writer and refresh methods have no
remaining code references. The full Host suite passes 719 tests; the last focused
UI suite passes 65 tests.

Creation failure feedback now belongs inside the Skill editor, with retained
UTF-8 drafts and an exact preview-token import. Returning from the preview restores
the actual New Skill opener. A screenshot review then caught a separate short
window defect despite passing action tests: the creation footer could be clipped.
Creation now shares the existing Skill frame/body/fixed-footer layout. Nine actual
CSP renderer configurations pass the stricter in-dialog feedback/button bounds,
54 prototype comparisons and 126 captures. The failed focus/layout evidence and
interrupted validation logs remain available; no assertions were relaxed.

Current controlled renderer artifacts:

- `target/lunar-settings/group-mentions/evidence.json`: three configurations.
- `target/lunar-settings/models-advanced-rerun/model-settings.json`: four paths,
  five geometry comparisons, twenty captures; advanced capabilities and Responses
  image configuration retain exact payloads and failure drafts.
- `target/lunar-settings/memory-final/memory-settings.json`: eleven paths,
  sixty comparisons and 150 captures; user candidate/confirmed/source/switch paths.
- `target/lunar-settings/skills-create-layout/skill-settings.json`: nine paths,
  54 comparisons and 126 captures; personal/folder/detail/create/error/import.
- `target/lunar-settings/groups-memory-final/member-terminal.json`: eleven paths,
  173 comparisons and 168 captures; group memory defaults off and exact revision
  actions, alongside existing member/folder/terminal regression.

These renderer runs have zero page errors or external requests. They use a
controlled Client under real CSP; they do not prove upstream model quality,
actual OS clipboard/pickers or user-profile persistence. Short-window creation,
390px group memory and model advanced dialogs were visually inspected. The
existing PostCSS missing-`from` warning remains recorded, not declared fixed.

Production, tests, configuration and SDK API reports are sealed in
`target/lunar-settings/frozen-sources-final.json` (3007 files). The latest complete
verification is running from the installed same-version pnpm 11.17.0 JS CLI;
`/tmp/wanex-verify-frozen-layout-final.log` is its authoritative log. Prior complete
attempts are failures or explicitly interrupted, not passing full gates.

The layout-frozen full gate subsequently found one stale App workflow assertion:
side queries expected a generic `image_description` even though the initial image
question now has exact `image_question` evidence. The reply/route/non-persistence
assertions already passed. The test now checks the original question digest,
session scope and input resource, plus identical evidence after the side query
and zero redundant generic records. The full App suite passes 244 tests. Sources
were resealed and the entire gate restarted; the authoritative current log is
`/tmp/wanex-verify-final-source-evidence.log`. The preceding layout-frozen full run
is a failed gate, not a complete pass.

The independent full UI run exposed three further failures: the assistant tests
still mocked a native select and used its superseded Default model label, and the
new model mark had a literal 13px font size. Tests now select the actual shared
Select through its Model label and assert both the saved endpoint and cleared
reasoning option. The mark uses the existing 13px small token. No visual value
changed and no guard was relaxed. UI full 963 tests and four controlled model
renderer configurations pass. Latest model artifacts are
`target/lunar-settings/models-token-final/model-settings.json`. The source-evidence
full attempt was explicitly interrupted after this discovery; it is not a pass.

## Completion review and next candidate work

The shortest supported journey is one provider connection, enabling its models,
then choosing global default/vision/image/lightweight endpoints. Existing admitted
Turns keep their bindings. User memory requires confirmation; group opt-in and
assistant restrictions compose without exposing private assistant records. Folder
Skills are discovered only through current authorization and reuse the Coding
path. Browser configuration has one writer; the actual TUI image-understanding
selector still uses the same vision key, not a second settings catalog.

Candidate follow-up work is evaluated explicitly:

- Automatic AI titles would add a new background request lifecycle, user rename
  conflict policy and accounting. Deterministic first-input titles are retained
  in this implementation; automatic titles are not claimed as delivered.
- Inventing built-in Skill packages would not validate any supplied artifact or
  shorten an existing source-discovery journey. No such packages are added.
- Live-provider image quality and native OS dialogs require their own actual
  boundary acceptance. Controlled local tests do not establish those results.
- No unrelated architectural/package migration or new visual redesign is
  justified by the current evidence. Preserve the approved HTML and extend
  acceptance when a concrete remaining interaction is identified.

The final complete run is `/tmp/wanex-verify-complete-final.log`; its result and
frozen-source comparison must be recorded before declaring this work accepted.

## Installed TUI correction and final reseal

The complete source gate, packaged Server and SDK consumers passed, but the first
installed TUI gate failed on inherited linear byte-order assumptions. Actual PTY
frames paint headings, status and body in varying order. A bounded Expect observer
now requires all semantic markers for a single action without changing action
order. Completed replies additionally require the interactive Send footer after
the current reply; historical completed markers cannot admit a Streaming answer.
Real Expect tests accept both orders and reject missing body/status/readiness or
readiness preceding the reply. All original post-hoc transcript, request, storage,
privacy, credential cleanup and terminal restoration checks remain in place.

That integration also exposed a real TUI feedback error introduced by the new
explicit-default rule: no active model was reported as no remaining provider.
English/Chinese copy now asks for a model selection; saved credentials do not
trigger onboarding when no model is selected. The PTY journey explicitly chooses
the surviving model and verifies its exact authorized request rather than relying
on automatic provider fallback. TUI full 144, script/actual-Expect 23 and types/lint
pass. Installed TUI now passes all three Provider/Team/final-removal journeys,
three credentials, zero remaining keychain credentials and terminal restoration;
see `/tmp/wanex-tui-current-completion-installed.log` and the standard installed
receipt under `target/distribution/tui`.

The preceding `/tmp/wanex-verify-complete-final.log` is a failed complete run due
to its TUI artifact stage. It must not be combined with this corrected artifact
result to claim a full pass. The final source reseal and complete gate follow.

## Final result

`/tmp/wanex-verify-final-resealed.log` finishes with **wanex verify passed**.
This is one complete run over the final sealed source, not a combination of
partial runs. Runtime 802 plus its existing skip, Host 719, App 244, UI 963,
Assistant 188, TUI 144, Desktop 321, Storage 119, Team 39, Rust 245 and Eval 64
pass. Root lint/types, protocol generation, ownership/contract/structure/distribution
audits, 31 SDK API reports, packaged Server workspace acceptance, four external
consumers, installed TUI and SDK determinism pass. Rust formatting/clippy also
passed before this freeze and again inside the complete gate.

All 3007 source/test/config/API files match their frozen SHA-256 hashes after the
complete run; `target/lunar-settings/final-source-verification.json` records the
result. The failed and interrupted runs above remain explicitly non-passing.
Existing large-file advisories and PostCSS missing-`from` warning are retained.
No dependency security clean-audit or whole-design pixel-fidelity claim is made.

The accepted product work covers A–G within the stated boundaries: group mentions,
folder identity, confirmed user memory with group opt-in/private isolation, unified
Skill sources, multi-model connections/global purposes/effective capabilities,
question-aware vision, Responses image generation and UI/API cleanup. Automatic
AI titles remain unimplemented; first-input deterministic titles are unchanged.
No new built-in Skill artifacts or live-provider quality claim are included.

Desktop must restart its main process to load the changed backend/native contracts;
renderer HMR alone cannot do so. No user process was stopped, no historical effects
were replayed, and no foreground acceptance, paid provider calls, user-profile
mutation, commit or push is claimed. TUI's authorized test-keychain fixtures were
removed and their remaining credential count was verified as zero.


## Follow-up: automatic titles (1986)

The historical automatic-title exclusion above describes the accepted 1985
snapshot. The user subsequently authorized this separate capability. Its current
owner is [automatic conversation titles](automatic-conversation-titles.md): one
background attempt, existing lightweight-purpose routing, durable manual-rename
protection, no extra preference and unchanged main conversation replay. Exact
1986 acceptance is recorded in its implementation ledger; do not apply the old
1985 complete-run result to these new sources.

### Follow-up 1988: Permanent deletion from Archived

The F/G decision to omit permanent deletion has been revised for individual
archived ordinary conversations. The archive tray retains its Restore pill and
uses Lunar’s neutral trash icon button beside it. The Settings confirmation
uses the system reference's compact alert dialog, a danger action and Cancel
as the initial focus. Keyboard Escape restores opener focus. A 390px touch
layout provides a 44px trash button.

System Service admits one archived, unscoped agent session by exact revision.
It deletes the durable transcript, execution history and exclusively managed
attachments. Durable shared references protect attachment bytes still in use.
Workspace files and independently owned resources are outside this operation.
A deletion receipt contains only the session identity and revision. It prevents
identity reuse and rejects a detached operation that tries to append late events.
A durable file cleanup queue handles an interruption after the database commit.
The dialog can still retry its exact request when cleanup fails after the
archive list has observed the database deletion.

Design source: `implementation/design/lunar/standalone/wanex-lunar-system.html`
(dialog and danger controls) and the standalone app (archive tray). Execution
evidence and scope are in external implementation 1988.

Final verification passed in one complete run with 3,020 unchanged frozen files.
The hidden Electron evidence verified keyboard cancel, 390px touch, cleanup
failure and retry, restoration of the other conversation, and physical data
state after reopening the isolated profile. Final screenshots and the receipt
are in `target/1988-archive-delete`.

## Follow-up 1993 — localized and concise operation details

Unexecuted first-party tools receive a static localized summary from their frozen
turn implementation, without admitting detail reads or execution authority. Provider
failure categories now have semantic App/Assistant codes; both conversation feedback
surfaces translate these codes rather than rendering server-language fallback text.
Unknown failures keep the incomplete title and existing admitted retry controls.

The Lunar terminal detail is one wrapped surface with separate accessible captured
output regions and exact copy values. Keep exit code, duration and actual errors;
omit redundant command/workspace headings, empty-output paragraphs and generic
command-failed notices when a nonzero exit already supplies the evidence. File
preview/status shares its caption; source truncation is explicit at the top and
retained lines are not hidden inside a fixed-height vertical scrollbar. Empty Tools
and Extensions settings keep one heading explanation and a short empty-state label.

External implementation 1993 records affected acceptance, failure corrections and
validation. Evidence: `target/1993-detail-clarity`. Model-authored reasoning is not
translated. This is a scoped correction, not a claim of whole-design fidelity.

## Follow-up 1994: unfinished response recovery

Continue and Regenerate are independent capabilities. Settled unfinished replies,
including provider rejection, can append a linked continuation; effect-bearing
responses cannot be regenerated. The UI shows only available actions: Continue
primary, Regenerate secondary when authorized, with no unavailable-action prose.
Queued/pending work temporarily disables existing actions. Historic notices cannot
act on a newer head; async feedback belongs to the exact operation.

Lunar notice/button geometry, step counts (only with complete evidence), calendar
dates and the model separator are retained. Known errors use localized copy;
unmatched errors show bounded recorded message text with credential patterns
redacted. Historical rows carry the same error projection, without exposing error
objects or changing stored state. This supersedes 1993's title-only unknown error.
External implementation 1994 records the user-directed simplification and final
verification; evidence is in `target/1994-response-recovery`.

1994 final verification: all44 workspace checks; complete App248/Assistant205/
Host743/UI975/Desktop321 tests; lint, whitespace and hidden Electron acceptance
passed on3,024 unchanged frozen files. Electron observed zero show/focus events;
local provider requests prove the two distinct actions. See implementation1994 and
`target/1994-response-recovery/final-checks.json`. No full-design or whole-distribution
verification claim. Desktop main reload is required for the backend projections.

## Follow-up 1995: skill management by source

Settings now presents one searchable catalog grouped as My skills, Built-in and
actual nonempty directory sources. Same-name directories use distinct path suffixes.
Create/import target the personal library; row menus expose view, enable/disable,
and personal-only removal. Enabled rows have no redundant status label. Empty
folders and the old personal/folder tabs and instructions are removed.

Assistant selection shares these source labels and uses All/Selected without
changing allowlist semantics. Inventory visibility does not grant filesystem
access or make a skill available in unrelated conversations. Existing authorized
multi-root discovery, immutable turn bindings and CAS remain the owners.

Lunar trays, menus, focus return, responsive action groups and per-row motion are
retained. No package, dependency, public API or native bridge added. External
implementation1995 records the plan, corrections and acceptance, with evidence in
`target/1995-skill-sources`. Final verification: all44 workspace checks, UI978/
Desktop321 tests, lint,9 skill paths,11 assistant paths,51 frame-motion comparisons,
and hidden Electron Host/native-store restart persistence/removal passed. Source
hashes match for3,029 files including the updated HTML. Zero window show/focus and
external requests; no whole-application fidelity or distribution-suite claim.
The next-candidate review rejects a new Project entity/native bridge/marketplace
for this bounded management journey; existing multi-root admission remains the owner.


## Follow-up 1996 — User-level shared skills

Desktop now supplies ~/.agents/skills to Host discovery. Managed imports and shared
sources use the existing My skills group; shared originals remain read-only and
Wanex enable preferences persist independently. Admission freezes complete copies
so later external edits cannot change a running turn. Host users opt in explicitly,
and private Codex/Claude directories are not scanned. Nested JSON metadata is
retained as annotations without granting tool authority. See skills-and-mcp.md and
external implementation/1996-user-skill-discovery.md for boundaries and verification.


1996 verification completed: complete pnpm verify passed, followed by real hidden
Electron shared/managed skill journeys and browser9 paths. Frozen3034 files unchanged.
Real read-only local discovery/isolated activation confirms all3 installed shared
packages. Receipt: target/1996-user-skills/final-checks.json. First-run unrelated
Select close assertion failure is retained in the external ledger; unchanged
focused and final complete reruns passed. Desktop main restart required.


## Follow-up 1997 — Real-length Skill list descriptions

Skill list names and descriptions use one-line ellipsis with stable trailing status
and menu; complete source text remains searchable and available in details. No
source rewriting or extra explanatory UI. Browser acceptance now includes the actual
lengths of the three installed skills across existing9 responsive/theme/touch cases,
including full-detail keyboard access and focus restoration. See external
implementation/1997-skill-list-density.md for original failure and final evidence.

1997 completed: workspace44, UI979, Desktop321, lint, browser9 journeys and hidden
Electron passed on unchanged frozen sources. Original long-description242px row
regression is covered by compact geometry/full-detail/search assertions. Receipt:
target/1997-skill-density/final-checks.json. No backend restart required for this
renderer-only correction in dev:desktop.

## Follow-up 2015 — Composer commands and navigation search

The ordinary composer opens an anchored command list for plan mode, goals and
temporary questions. The global palette leads with recent conversations and
invokes Lunar shortcuts through the existing action owners. Runtime extension
commands use the existing input, review and execution flow. The built-in
diagnostic status handler is hidden from the visible catalog. See external
implementation/2015-composer-commands-and-navigation.md for the acceptance
criteria and results.

## Contextual composer commands (2016)

The ordinary composer offers new chat for an existing conversation, compaction
when the current session can compact, and skills available to the selected
assistant. Choosing a skill leaves a removable draft chip. Group slash actions
stop a running round or target a skill to one member. With several eligible
members the picker resolves the recipient inline. Existing keyboard, draft,
attachment and round owners continue to own their respective actions.

When commands and skills match the same slash query, the shared popup shows
Commands first and Skills second. Both use the existing Lunar palette caption
style and share one keyboard navigation order. A single matching category
and the member chooser display options directly.

## Ordinary new-chat home (2018)

The empty conversation uses the Lunar welcome moon, time-based greeting, composer
and responsive action cards. Plan first and Set a goal select the existing
composer workflows. A starter can replace an untouched example and preserves
user edits. The folder action uses the current grant, an exact recent reference,
or the native picker, according to Host state. A missing folder capability omits
the card. Creating a goal or sending a plan requires submitting the composer.

The isolated Electron acceptance in `apps/desktop/acceptance/lunar/home.mjs`
compares both renderers at three viewport sizes, exercises narrow scrolling and
submits each workflow through the real Desktop Host with a loopback provider.

## Conversation memory feedback (2019)

A keyboard- and touch-accessible notice above the composer presents the
actual memory state for the open conversation. Saved memories can be undone.
Candidates offer confirmation and dismissal there. Legacy preference discovery
can be upgraded to automatic preference saves from the confirmation notice.
The settings library still exposes the record text, provenance and revision
history. The desktop acceptance is `apps/desktop/acceptance/lunar/memory-writes.mjs`.

Memory writes in the reply's execution details use the same outline icon as
the memory settings page. Successful executions show the shared check alongside the memory outcome.
Selecting a remembered row reveals the text committed by that operation.
The row starts collapsed. Hover and keyboard focus replace the leading symbol with the shared disclosure arrow. A tap anywhere on the row opens its detail. A failed update displays a localized
label and uses the same disclosure when the Host provides a reason.


Weather activity uses its verified query identity for the row icon and the
group count. Historical single-day receipts show the captured local date;
multi-day receipts show the returned span. Webpage reads, web searches and
file reads keep separate counts in mixed groups. See implementation 2023.

## Schedule editing · phase 2025

One frequency choice owns the editable rule. Single dates, intervals, weekdays,
multiple weekdays and monthly dates have direct controls. The time parts use
Lunar keyboard-accessible selects. An explicit advanced expression preserves
custom schedules. Preview and Host dispatch use the same pure next-occurrence
calculation with the trigger's timezone; only Host schedules work. Renderer acceptance uses an isolated profile and a controlled clock in boundary tests.

The schedule settings browser matrix covers the dialog in both locales, light
and dark themes, desktop and narrow viewports. The hidden Electron journey
creates a disabled multi-weekday schedule in isolated SQLite, restarts, reopens
it and verifies a custom expression survives editing. See the 2025 implementation
record and target/2025-schedule for the run evidence.

## Custom recurrence · phase 2026

The schedule editor accepts a typed time or a Lunar picker. Calendar rules expose the timezone beside timing, and once/elapsed intervals show the device timezone. Custom repeat edits a start date, a week interval and weekdays, with an explicit expression editor. The optional Assistant Schedule capability persists anchored local weeks and uses one occurrence evaluator for preview and Host planning. Complex rules preview their next three instants. Run options contain conversation, model and missed-run behavior. The list owns pause/resume. See implementation/2026-contextual-schedule-recurrence.md.

## Complete scheduled execution and UX · phase 2027

Schedule status now projects live turn execution truth (`queued`, `running`, `waiting`, `succeeded`, `failed`, `cancelled`, `interrupted`, `recovery_required`) with session/turn links and bounded error summaries, while occurrence and scheduled-turn lifecycle transitions publish live schedule invalidations without waking the definition controller loop redundantly. The optional Assistant Schedule surface adds `runScheduleNow` (idempotent manual execution with non-overlap) and `listScheduleRuns` (recent run history), three-way session policy (`isolated` dedicated session, `new_each_run` per-run session, and `reuse` named conversation), optional `endsAt`, month-end `L` recurrence, a 60-second misfire grace window, and Electron `powerMonitor` resume wake. The Lunar UI adds search/filter/sort, cursor pagination, run history dialog, run-now + jump-to-conversation, duplicate, preview-while-disabled, searchable timezone picker with UTC offsets, keyboard-navigable calendar with Today shortcut, improved interval layout, Cron presets, and scheduled-session indicators in the sidebar. See implementation/2027-complete-schedule-execution-and-ux.md.

## P0 foundation fixes and Lunar craft · phase 2028

Resolved verified cross-module P0 defects without adding packages or compatibility debt: `Cmd/Ctrl+K` and `Cmd/Ctrl+N` now work when focus rests on the document surface (single shell, no modal open); scheduled sessions reserve their sidebar state slot so the calendar glyph never overlaps titles; `EditorDialog` centers via `Dialog.Viewport` so nested confirmations and dialogs cover the full viewport without `translate` containment traps; `ModelPicker`/`AssistantPicker` honor `--available-height`; `ComposerReasoningPicker` collapses to an accessible icon pill at `<=540px` instead of disappearing; Desktop `openExternalUrl` admits credential-free `https://` URLs for MCP OAuth alongside loopback previews while rejecting unsafe schemes/credentials, and Electron `BrowserWindow` matches Lunar's dark/light ground on launch; `Settings → Models` renders the host-managed notice on remote locations instead of infinite loading, Settings navigation adds hairline group dividers while preserving exact first-item geometry, `navigationGuard` covers Schedules and Models, and verified-unused legacy CSS and stray backup files were removed; `lineDiff` trims common prefix/suffix before bounded LCS and `FileDiffView` expands collapsed gap rows inline; `MarkdownDiagram` allows valid `<br/>`/arrows/generics/stereotypes while blocking dangerous HTML tags/handlers, `MarkdownCodeBlock` highlights 28+ languages, single inline images preserve natural aspect ratio, `CommandPalette` exposes its close button and steps back on `Escape` in sub-stages, `WorkspacePanel` `onAdopt` routes into Team drafts, composer shows drag-and-drop highlight, and `schedules.module.css` uses pure Lunar tokens. Frozen checks and full suites passed (`@wanex/assistant-ui`: 98/98 files, 1,010 tests; `@wanex/desktop`: 49/49 files, 325 tests). See implementation/2028-p0-foundation-fixes-and-craft.md.

## Workbench & everyday/coding ergonomics · phase 2029

Added desktop pointer/keyboard drag-resizing (`320px`–`min(820px, 60vw)`, double-click/Home reset) to `WorkspacePanel` with live transition suppression; extended global navigation shortcuts with `Cmd/Ctrl+B` (sidebar), `Cmd/Ctrl+,` (settings), and `Cmd/Ctrl+J` (workbench), surfacing Toggle Sidebar, Toggle Workbench, Compact Context, and `<kbd>` shortcut hints in `CommandPalette`; added Lightbox zoom (`100%`–`300%` via `+`/`-`/`0`, Ctrl/Cmd-wheel, and controls) and expanded `ResourceText` safe UTF-8 preview MIME types with verified-bytes local download; surfaced `GoalReadModel` `stopPolicy.maxAttempts`, `successCriteria`, `boundaries`, and `constraints` in `GoalDetails`; upgraded Desktop Workbench Terminal (allowlisted developer/proxy env vars, validated POSIX `$SHELL`, selection-to-chat `onAdopt`, and clean Restart after exit) and Embedded Browser (allowed `target="_blank"` links navigate in-tab instead of being dropped). Frozen checks and full suites passed (`@wanex/assistant-ui`: 98/98 files, 1,012 tests; `@wanex/desktop`: 49/49 files, 326 tests). See implementation/2029-workbench-and-ergonomics.md.


## Core conversation & desktop ergonomics · phase 2030

Added selected-text quote-to-composer (`SelectionQuotePopover` floating Lunar pill with `formatQuoteBlock`), one-click Conversation Markdown export (`formatConversationMarkdown` / `/export` in `CommandPalette`), direct in-flight composer steering (`steer-current-response` via quiet `Guide now` / `立即引导` action when `capabilities.steerable` is true), structured context-capacity diagnostics with exact token/resource counts and a direct one-click Compact action in `MessageActions`, and Desktop window bounds persistence (display-clamped atomic `desktop-window-state.json`, bypassed in acceptance/proof runs) plus bounded `render-process-gone` crash recovery (max 3 reloads per 60s) in `apps/desktop/src/main.ts`. Frozen checks and full suites passed (`@wanex/assistant-ui`: 98/98 files, 1,014 tests; `@wanex/desktop`: 50/50 files, 329 tests). See implementation/2030-conversation-and-desktop-ergonomics.md.


## Approval batch actions, SubAgent progress & local quick-connect · phase 2031

Added sequential revision-fenced batch approval (`Allow all once` / `全部允许一次`, `data-ui-approval-batch="approve_once"`) to `ApprovalPanel` when 2+ pending approvals support `approve_once`, locking individual buttons while in flight and stopping cleanly on failure; added a multi-task progress summary bar (`data-ui-child-tasks-summary`) to `ChildTasks` for 2+ delegated tasks; and added one-click local server quick-fill chips (`Ollama`, `LM Studio`, `vLLM`) with loopback key hint to `ModelSettingsDialog` for `openai-compatible` connections. Frozen checks and full suites passed (`@wanex/assistant-ui`: 98/98 files, 1,017 tests; `@wanex/desktop`: 50/50 files, 329 tests). See implementation/2031-approvals-subagents-and-local-models.md.


## Cross-session SQLite FTS5 search & archived read-only preview · phase 2032

Added bottom-up cross-session full-text search (`search-sessions` core session read command across `@wanex/protocol`, `schemas/storage-rpc`, `wanex-system-service`, `@wanex/storage`, `@wanex/app`, `@wanex/assistant`, `@wanex/assistant-host`, `@wanex/assistant-ui`, and `@wanex/desktop`) backed by an additive, disposable SQLite FTS5 (`tokenize='trigram'`) index (`crates/system-service/src/session_search.rs`) with trigger-driven incremental plain-text syncing, CJK/code/English support, superseded & tool message exclusion, and synchronous purge on archived deletion. Wired debounced full-text message search hits (with excerpts and `Archived` badges) into `CommandPalette`, and added `ArchivedConversationPreviewDialog` (`packages/assistant-ui/src/ui/settings/archived-preview.tsx`) reusing the read-only `readConversation` contract with Export Markdown and one-click Restore from both `Settings → Archived` and `CommandPalette` archived hits. Frozen verification passed: Rust `fmt`/`clippy`/245 tests, storage RPC schema check, 31 SDK API reports, 9 public-contract audit tests, `@wanex/storage` (119), `@wanex/app` (248), `@wanex/assistant` (221), `@wanex/assistant-host` policy tests (14), `@wanex/assistant-ui` (1,019), and `@wanex/desktop` (329). See implementation/2032-cross-session-fts5-search-and-archived-preview.md.


## Workbench Files & Git explorer · phase 2033

Added a Main-owned, realpath-contained workspace explorer and read-only Git status/diff reader (`apps/desktop/src/workbench/explorer.ts`, wired through `bridge.ts` and `owner.ts` with `GIT_OPTIONAL_LOCKS=0`, 4s timeout, and strict entry/byte caps) plus the `Files & Git` tool tab in `WorkspacePanel` (`packages/assistant-ui/src/ui/workbench/panel.tsx`) and Desktop `FilesView` (`apps/desktop/src/renderer/workbench/files.tsx`). Users can browse lazy-loaded directory trees, preview files with the shared 28+ language `MarkdownCodeBlock` highlighter, inspect Git branch/ahead/behind/changed files with Staged/Unstaged colored unified diffs, and send any file or diff into chat in one click (`onAdopt`). Frozen checks and full suites passed (`@wanex/assistant-ui`: 98/98 files, 1,020 tests; `@wanex/desktop`: 51/51 files, 333 tests). See implementation/2033-workbench-files-and-git.md.


## Desktop system tray keep-alive & global summon · phase 2034

Added an in-memory anti-aliased Lunar crescent tray icon generator (`createLunarTrayIconPng`) and `installDesktopTrayAndShortcut` (`apps/desktop/src/tray.ts`) with localized Show/Hide/Quit menu (`apps/desktop/src/localization/{resources.ts,native.ts}`), `CommandOrControl+Shift+Space` global summon/hide toggle, `trayKeepAlive` window-close continuity in `apps/desktop/src/lifecycle.ts` so background scheduled tasks keep running when closing the window on interactive sessions, and unified `summonAssistantWindow` + clean `lifecycle` disposal in `apps/desktop/src/main.ts` (strictly disabled during acceptance/proof runs). Frozen checks and full Desktop test suite passed (`@wanex/desktop`: 52/52 files, 336 tests). See implementation/2034-desktop-tray-and-global-summon.md.



## Global usage analytics & cost overview · phase 2035

Added bottom-up cross-conversation usage aggregation (`read-usage-summary` core session read command across `@wanex/protocol`, `schemas/storage-rpc`, `wanex-system-service`, `@wanex/storage`, `@wanex/app`, `@wanex/assistant`, `@wanex/assistant-host`, `@wanex/assistant-ui`, and `@wanex/desktop`) backed by pure read-only SQLite aggregation (`crates/system-service/src/usage_summary.rs`) over `provider_invocation` and deduplicated `provider.call.accounted` events with optional `[sinceMs, untilMs]` bounds, UTC daily buckets, and per-model breakdown. Added `Settings → Usage` (`packages/assistant-ui/src/ui/settings/{usage.tsx,usage.module.css,usage-pricing.ts}`, mounted in group 3 when `client.readUsageSummary` is present) with Today / 7d / 30d / All segmented switcher, 4 KPI cards (total tokens, requests & conversations, cache read ratio, estimated reference cost), pure-CSS stacked daily bar chart, per-model breakdown table, and transparent reference USD pricing that omits local/custom models. Frozen verification passed: Rust `fmt`/`clippy`/254 tests, storage RPC schema check, 31 SDK API reports, 9 public-contract audit tests, all 7 TypeScript package checks, `@wanex/storage` (119), `@wanex/app` (248), `@wanex/assistant` (221), `@wanex/assistant-host` policy tests (14), `@wanex/assistant-ui` (1,022), and `@wanex/desktop` (336). Desktop main restart required for native binary and IPC changes. See implementation/2035-global-usage-analytics-settings.md.



## Side-by-side syntax-highlighted diffs & personal Skill inline editing · phase 2036

Upgraded `FileDiffView` (`packages/assistant-ui/src/ui/conversation/{file-diff.tsx,file-diff.module.css,line-diff.ts,markdown-code.tsx}`) with `+added / −deleted` counts, a **Unified / Split** side-by-side view toggle pairing adjacent deletion/addition runs (`buildSplitDiffRows`), and bounded per-line syntax highlighting by file extension reusing the existing 28+ language `highlight.js` registry with pure Lunar token colors. Added CAS-fenced inline editing for single-file personal skills (`packages/assistant-ui/src/ui/settings/{use-skills.ts,skill-dialog.tsx,skills.tsx}`): `SkillDialog` exposes `Edit` only when `scope === "personal"` and `files` contains only `SKILL.md` (protecting multi-file imported packages), strips YAML frontmatter cleanly into the existing `EditorDialog` with locked skill name and `navigationGuard`, saves via `preview` + `import({ token, expectedRevision })`, and preserves user edits on revision conflict. Frozen checks and full suites passed (`@wanex/assistant-ui`: 98/98 files, 1,024 tests; `@wanex/desktop`: 52/52 files, 336 tests). See implementation/2036-split-diff-and-skill-editing.md.



## First-run provider onboarding & shared Lunar StatusToast · phase 2037

Extracted one shared Lunar floating confirmation pill (`packages/assistant-ui/src/ui/primitives/{toast.tsx,toast.module.css}`, `StatusToast`) with pure Lunar tokens, reduced-motion handling, optional action button, and bounded auto-dismiss timer cleanup, adopting it across `SchedulesSection` (replacing duplicate toast CSS/timer while preserving `data-ui-schedule-status`), `SkillsSection` (`data-ui-skill-status`), `ModelsSection` (`data-ui-provider-status`), and `/export` conversation Markdown export in `AppView` (`data-ui-export-status`). Added a status-aware `ProviderOnboardingCard` (`packages/assistant-ui/src/ui/conversation/{onboarding.tsx,onboarding.module.css}`) mounted in `empty-stage` strictly when `!providerRunGate.canRun && !connectionUnavailable && client.listProviders !== undefined`, presenting cloud and local model guidance with a 1-click button into `Settings → Models`. Frozen checks and full suites passed (`@wanex/assistant-ui`: 98/98 files, 1,026 tests; `@wanex/desktop`: 52/52 files, 336 tests). See implementation/2037-onboarding-and-shared-toast.md.

Follow-up fix (macOS Settings sidebar): moved the `integrated-macos` 44px drag pseudo-element from `.settings-page::before` onto `.settings-nav::before` with `position: relative` on `.settings-topbar` and `z-index: 1` on `.settings-nav-toggle` so collapsing the Settings sidebar no longer leaves `[data-ui-settings-navigation-open]` buried under a window drag region; matched `84px` macOS traffic-light clearance and added the matching Lunar `--dur-layout` / `--spring-soft` collapse/expand transition with reduced-motion opt-out. Verified on frozen revision (`@wanex/assistant-ui`: 98/98 files, 1,027 tests; `@wanex/desktop`: 52/52 files, 336 tests).



## Workbench file search, split syntax-highlighted Git diffs & Usage CSV export · phase 2038

Added Main-owned bounded workspace file search (`searchWorkspaceFiles` in `apps/desktop/src/workbench/explorer.ts`, max depth 8 / 4,000 visited / 80 matches, skipping build/vendor dirs with realpath symlink containment) wired through `files-search` in `bridge.ts`/`owner.ts`, and extended `readWorkspaceGitDiff` with bounded binary-safe `beforeText`/`afterText` reads (`GIT_OPTIONAL_LOCKS=0`, 256 KiB cap) for unstaged, staged, and untracked files. Exported `FileDiffView` from `@wanex/assistant-ui/client` and upgraded Desktop `FilesView` (`apps/desktop/src/renderer/workbench/{files.tsx,styles.css}`) with debounced quick filename search and rich `FileDiffView` (Unified/Split toggle + syntax highlighting + stats) in the Git `Changes` tab. Added RFC-4180 UTF-8 BOM CSV export (`formatUsageSummaryCsv`) and shared `StatusToast` confirmation to `Settings → Usage` (`packages/assistant-ui/src/ui/settings/{usage.tsx,usage-pricing.ts}`). Frozen checks and full suites passed (`@wanex/assistant-ui`: 98/98 files, 1,028 tests; `@wanex/desktop`: 52/52 files, 337 tests). Desktop main restart required for new workbench IPC handler. See implementation/2038-workbench-search-split-git-diff-and-usage-csv.md.



## Reading text size & provider connection test · phase 2039

Added persisted reading text size preference (`textSize?: "small" | "default" | "large"`) through `RendererPreferences` (`apps/assistant/src/{model.ts,surface/input/common.ts}`), `@wanex/assistant-ui` projection (`application/{model/view.ts,projection.ts,view/settings.ts}`), `data-text-size` Lunar token overrides (`packages/assistant-ui/src/assets/tokens.css`, `ui/shell/app.tsx`), and a 3-way `Segmented` control in `Settings → Appearance` (`ui/settings/appearance.tsx`). Added non-mutating **Test connection** with round-trip latency (`ms`), discovered model count, and clear auth/timeout/network error feedback in `ModelSettingsDialog` (`ui/settings/{models.tsx,model-dialogs.tsx,model-settings.module.css}`), reusing the existing `Client.discoverProviderModels` contract with sequence-fenced state cleanup. Frozen checks and full suites passed (`@wanex/assistant`: 28/28 files, 221 tests; `@wanex/assistant-ui`: 98/98 files, 1,030 tests; `@wanex/desktop`: 52/52 files, 337 tests). See implementation/2039-reading-text-size-and-provider-test.md.



## Composer @ workspace file mentions · phase 2040

Added Host-authorized read-only workspace file search (`SURFACE_COMMANDS.searchWorkspaceFiles`, policy `"read"`, `commandCount: 111`) across `apps/assistant/src/{workspace-folders.ts,surface/*}`, `apps/assistant-host/src/workspace/folders.ts` (strictly scoped to active durable session grants with max depth 8 / 3,000 visited cap, vendor/build directory exclusions, `realpath` symlink containment, and automatic `<folderName>/` prefixing when multiple folders are attached), `@wanex/assistant-ui` (`application/*`, `client/*`), and Desktop IPC (`bridge.ts`, `owner.ts`, `ipc.ts`, `preload.ts`, `renderer/assistant/client.ts`). Added `packages/assistant-ui/src/ui/composer/file-mentions.tsx` (`atFileToken`, `applyAtFileMention`, debounced `AbortController`-fenced `useComposerFileMentions`, keyboard `↑`/`↓`/`Enter`/`Tab`/`Esc`, and Lunar `ComposerFileMentionList`) integrated into `AppView` (`ui/shell/app.tsx`) alongside `/` commands without affecting Team `@` assistant mentions. Frozen checks and full suites passed (`@wanex/assistant`: 28/28 files, 221 tests; `@wanex/assistant-host` policy + folder tests: 3/3 files, 32 tests; `@wanex/assistant-ui`: 98/98 files, 1,031 tests; `@wanex/desktop`: 52/52 files, 337 tests). Desktop main restart required for new IPC channel. See implementation/2040-composer-at-file-mentions.md.


### Phase 2041 — Conversation Branching (Materialized Session Fork)

Implemented end-to-end conversation branching across `@wanex/protocol`, `schemas/storage-rpc/storage-rpc.schema.json` (`"fork-session"`), `wanex-system-service` (`sessions/fork.rs`, additive `session_fork` table, `SESSION_SELECT`, `read_session_history` `fork`/`childForks`, `purge.sql`), `@wanex/storage`, `@wanex/app`, `@wanex/assistant` (`SURFACE_COMMANDS.forkSession`, `commandCount: 112`, signed cursor resolution, `forkSource`/`forkOrigin`/`branches` transcript projection), `@wanex/assistant-host` (`REMOTE_COMMAND_POLICY`, independent `WorkspaceFolderPort.inheritFolders` with `"read"` downgrade), `@wanex/assistant-ui` (`GitBranch` message action, `ForkConversationDialog` with honest no-rollback notice and folder inheritance selector, `ForkOriginDivider`, `BranchLinksPill`, flat sidebar branch icon + `…` menu action, `/fork` & `⌘K` shortcut, post-fork `StatusToast` with "Original" quick-return), and Desktop session cache (`history-cache.ts`). Frozen checks and full suites passed: Rust `fmt`/`clippy`/`wanex-system-service` 257/257, `generate:storage-rpc --check`, `api:sdk` (31 reports), `test:public-contract-audit` 9/9, 7-package `check`, `@wanex/storage` 119/119, `@wanex/app` 248/248, `@wanex/assistant` 221/221, `@wanex/assistant-host` (policy + folders) 33/33, `@wanex/assistant-ui` 1,034/1,034 (incl. `lunar-tokens.test.ts`), `@wanex/desktop` 337/337. Desktop restart required for updated Rust `wanex-system-service` binary and renderer bundle. See implementation/2041-conversation-fork.md.

- Follow-up UI fix for Phase 2041: excluded `[data-ui-branch-links]` from `.message-actions > button` 28×28 icon-button rules in `packages/assistant-ui/src/ui/conversation/styles.module.css`, moved `BranchLinksPill` to a `trailing` slot with `ChevronDown` after timestamp/model metadata, replaced nonexistent `var(--hair)` with real Lunar `var(--line)` / `var(--line-strong)` tokens in `fork.module.css`, and added CSS regression assertions (`@wanex/assistant-ui` 1,034/1,034, `@wanex/desktop` 337/337).

- Follow-up UI refinement for Phase 2041: unified `BranchLinksPill` and `ForkOriginDivider` to borderless Lunar ghost typography (`· ⎇ 1 个分支 ▾`, hover-only surface fill, `ContextCompaction`-style hairline) and eliminated the left-edge blank gap on branched historical footers (`opacity: .72` flush-left row → `1` on hover/focus, reduced-motion safe; `@wanex/assistant-ui` 1,034/1,034, `@wanex/desktop` 337/337).


### Phase 2042 — Search Jump-to-Message, Sibling Branch Switcher, and Branch-and-Edit

Completed three interaction closures on search and branching: (1) `⌘K` full-text message search hits now jump directly into the target session, auto-load bounded earlier history pages (up to 8) if needed, reveal the exact matching `row.sequence`, and apply a timed Lunar focus highlight (`data-ui-search-target="true"`); (2) added optional `siblings` to `SessionForkProvenance` (`@wanex/protocol`, `wanex-system-service/src/sessions/fork.rs`, `@wanex/storage`, `@wanex/assistant`) and a borderless Lunar sibling dropdown beside "View original" in `ForkOriginDivider`; (3) added "Send in new branch" (`data-ui-branch-and-send`) in `QuestionEditor` for historical text questions following a settled reply, forking up to the prior turn and submitting into the new branch with a `StatusToast` quick-return link while keeping the original thread untouched. Also hardened `ConversationTimeline`'s `VirtualTimeline` item-to-`rowIds` mapping when `ForkOriginDivider` is present. Frozen checks and suites passed: Rust `fmt`/`clippy`/257 tests, `api:sdk` (31 reports), `test:public-contract-audit` (9/9), 6-package `check`, `@wanex/storage` (119), `@wanex/assistant` (221), `@wanex/assistant-ui` (1,037), `@wanex/desktop` (337). See implementation/2042-search-jump-sibling-branches-and-branch-edit.md.


### Phase 2043 — In-Conversation Find (`⌘F`)

Added a native Lunar floating `ConversationFindBar` (`packages/assistant-ui/src/ui/conversation/{find-bar.tsx,find-bar.module.css}`) triggered by `⌘F` / `Ctrl+F` (yielding to dialogs, settings, and `[data-ui-terminal]`) and `⌘K` Command Palette. Matches case-insensitively across non-superseded conversation text rows (`findConversationMatches`), displays `current / total` counts with `Enter` / `Shift+Enter` stepping and `Escape` focus restoration, drives `VirtualTimeline.reveal` for virtualized history, and highlights matched rows (`data-ui-find-match`, `data-ui-find-active`) plus non-DOM-mutating inline `CSS.highlights` ranges (`::highlight(wanex-find-*)`) with reduced-motion opt-out. Frozen checks and suites passed (`@wanex/assistant-ui`: 98/98 files, 1,038 tests incl. `lunar-tokens.test.ts`; `@wanex/desktop`: 52/52 files, 337 tests). See implementation/2043-in-conversation-find.md.


### Phase 2044 — Workbench ↔ Composer Bidirectional Bridge

Added Main-owned `files-reveal` (`apps/desktop/src/workbench/{bridge.ts,owner.ts,ipc.ts}`) validating every relative path against the open `FilesTab.root` via `resolveContainedPath` before invoking `shell.showItemInFolder` (strictly disabled during headless acceptance). Added file preview quick actions (`@mention`, Copy relative path with checkmark feedback, Reveal in Finder) and Git `Changes` 1-click `Review changes` / `Draft commit` prompt actions (`formatGitActionPrompt`) in `apps/desktop/src/renderer/workbench/{files.tsx,styles.css}`, localized in `packages/assistant-ui/src/i18n/workbench.ts`, and focused the active Composer automatically on `WorkspacePanel.onAdopt` in `packages/assistant-ui/src/ui/shell/app.tsx`. Frozen checks and suites passed (`@wanex/assistant-ui`: 98/98 files, 1,038 tests; `@wanex/desktop`: 53/53 files, 340 tests incl. `lunar-tokens.test.ts` and `packaging-policy.test.mjs`). Desktop main restart required for the new workbench IPC handler. See implementation/2044-workbench-composer-bridge.md.


### Phase 2045 — Keyboard Shortcuts Cheatsheet (`⌘/`) & Session Navigation History (`⌘[` / `⌘]`)

Added a pure-Lunar `ShortcutsDialog` (`packages/assistant-ui/src/ui/navigation/{shortcuts-dialog.tsx,shortcuts-dialog.module.css}` built on `EditorDialog`, triggered by `⌘/` and `⌘K` Command Palette) grouping Navigation, Conversation, and Composer shortcuts with platform-appropriate keycaps and live `sendKey` reflection. Added a bounded 64-entry visited conversation/group navigation stack (`packages/assistant-ui/src/ui/navigation/session-history.ts`) wired into `AppView` and `useNavigationShortcuts` (`⌘[` / `⌘]`, plus non-Mac `Alt+←` / `Alt+→` outside text inputs) without duplicating entries during back/forward replay. Frozen checks and suites passed (`@wanex/assistant-ui`: 98/98 files, 1,039 tests incl. `lunar-tokens.test.ts`; `@wanex/desktop`: 53/53 files, 340 tests). See implementation/2045-shortcuts-modal-and-session-history.md.


### Phase 2046 — Single-Message Markdown Export & Code-Block Download

Added `downloadReplyMarkdown`, `codeBlockFilename`, and `downloadCodeBlock` in `packages/assistant-ui/src/ui/conversation/export-markdown.ts`, a `Download` button (`[data-ui-code-download]`) in `MarkdownCodeBlock`'s code toolbar inferring extensions across 30+ languages (plus `Dockerfile`, `Makefile`, `diagram.mmd`, fallback `snippet.txt`), and a quiet `Save reply as Markdown` button (`[data-ui-action="export-reply"]`) in `MessageActions` on settled assistant replies with shared `StatusToast` confirmation. Frozen checks and suites passed (`@wanex/assistant-ui`: 98/98 files, 1,040 tests incl. `lunar-tokens.test.ts`; `@wanex/desktop`: 53/53 files, 340 tests). See implementation/2046-single-message-and-code-export.md.


### Phase 2047 — Desktop Quick Ask Summon & Tray New-Conversation Action

Evaluated Quick Ask against Desktop's single-window ownership and packaging policy, rejecting a duplicate floating `BrowserWindow` in favor of a typed single-window summon flow: added localized `trayNewChat` ("New quick chat" / "快速新对话") to `apps/desktop/src/tray.ts` and `localization/{resources.ts,native.ts}`, added `DESKTOP_ASSISTANT_IPC.summon` (`"focus" | "new"`) across `apps/desktop/src/{assistant/bridge.ts,preload.ts,main.ts}`, and subscribed in `apps/desktop/src/renderer/product.tsx` so global summon (`⌘⇧Space`) immediately focuses the active composer (when no modal/Settings/input owns focus) and Tray "New quick chat" opens a fresh conversation with immediate composer focus. Final frozen verification across Phases 2042–2047 passed: Rust `fmt`/`clippy`/257 tests, `api:sdk` (31 reports), `test:public-contract-audit` (9/9), 6-package `check`, `@wanex/storage` (119), `@wanex/assistant` (221), `@wanex/assistant-ui` (1,040), `@wanex/desktop` (340 incl. `packaging-policy.test.mjs`). Desktop main restart required for updated Rust binary and Main IPC handlers. See implementation/2047-desktop-quick-ask-summon.md.


### Phase 2048 — Conversation ↔ Workbench Bidirectional Link & Line-Range Snippet Mentions

Completed bidirectional linking between conversation diffs and the Desktop Workbench: (1) added `WorkbenchFileContext`, `WorkspacePanel` `fileRequest` tab reuse/creation, and quiet Lunar `data-ui-open-in-workbench` triggers on non-deleted files in `WorkspaceChangeCard` and `FileDiffView` (`allowWorkbenchOpen={false}` inside `FilesView`); (2) added `requestedFile` handling in `apps/desktop/src/renderer/workbench/files.tsx` with ancestor-directory expansion (and pending open prompt when no folder is open yet, preserving explicit folder authorization); (3) added `resolveLineRangeInText` / `formatLineRangeMention` with live code-selection tracking surfacing a Lunar `Mention Lstart–Lend` pill that inserts `@path#Lstart-Lend` with fenced code into the Composer. Frozen checks and suites passed (`@wanex/assistant-ui`: 98/98 files, 1,041 tests; `@wanex/desktop`: 53/53 files, 341 tests). See implementation/2048-conversation-workbench-bidirectional-link.md.


### Phase 2049 — Sidebar & Workbench Layout Persistence

Persisted `sidebarCollapsed` and custom `workbenchPanelWidth` (`320..820` or `null` reset) durably through SQLite-backed `RendererPreferences` (`apps/assistant/src/{model.ts,surface/input/common.ts,shell.ts}` and `apps/assistant-host/src/state/storage.ts`, also closing SQLite persistence for `textSize`). Hydrated layout state in `AppView` (`packages/assistant-ui/src/ui/shell/app.tsx`) and added `onResizeCommit` on `WorkspacePanel` (`packages/assistant-ui/src/ui/workbench/panel.tsx`) so pointer-move stays 60fps local while drag-end / keyboard / double-click commits persist cleanly without remounting navigation or draft owners. Frozen checks and suites passed (`@wanex/assistant`: 222 tests; `@wanex/assistant-ui`: 1,042 tests; `@wanex/desktop`: 341 tests). See implementation/2049-layout-persistence.md.


### Phase 2050 — Usage Monthly Reference Budget & Threshold Alert

Added SQLite-persisted `monthlyBudgetUsd?: number | null` (`> 0 && <= 100_000`, `null` to clear) on `RendererPreferences` (`apps/assistant/src/{model.ts,surface/input/common.ts,shell.ts}`, `apps/assistant-host/src/state/storage.ts`), `evaluateMonthlyBudget` (`packages/assistant-ui/src/ui/settings/usage-pricing.ts`), and a pure-Lunar monthly reference budget card with progress bar, `≥80%` approaching / `≥100%` exceeded alerts, and inline set/edit/clear controls in `Settings → Usage` (`usage.tsx`, `usage.module.css`, `page.tsx`), querying current UTC calendar-month usage only when a budget is configured. Frozen checks and suites passed (`@wanex/assistant`: 222 tests; `@wanex/assistant-ui`: 1,043 tests; `@wanex/desktop`: 341 tests). See implementation/2050-usage-monthly-budget.md.


### Phase 2051 — Desktop Crash Recovery, Complete Native Menu & Enriched System Notifications (Completed)

Extended `DesktopSummonMode` (`"focus" | "new" | "settings" | "shortcuts"`), wired `New Conversation` (`CmdOrControl+N`), `Settings…` (`CmdOrControl+,`), and Help → `Keyboard Shortcuts` (`CmdOrControl+/`) into localized `menuTemplate` (`apps/desktop/src/localization/{resources.ts,native.ts}`, `main.ts`, `renderer/product.tsx`, `packages/assistant-ui/src/{client/contracts.ts,ui/shell/app.tsx}`), added interactive Reload / Quit crash recovery fallback when `render-process-gone` exhausts the 3-in-60s reload budget (`acceptance === undefined`) plus `child-process-gone` logging, and added optional sanitized conversation/group `title` (≤120 chars, control-char stripped, `body` still rejected) on `AttentionNotification` (`apps/desktop/src/notifications/{bridge.ts,ipc.ts}`, `renderer/assistant/directory.ts`) rendering `Wanex · <Title>`. Frozen checks and suites passed (`@wanex/assistant-ui`: 1,043 tests; `@wanex/desktop`: 343 tests). See implementation/2051-desktop-crash-recovery-menus-notifications.md.


### Phase 2052 — Schedules Assistant Binding & Conversational Schedule Tools (Completed)

Added optional `assistantId` binding on `ScheduleDefinitionSpec` / `ScheduleDefinitionInput` / `ScheduleDefinitionSummary` (`apps/assistant/src/schedule/{model.ts,service.ts}`, `surface/{input,validation}/schedule.ts`, `apps/assistant-host/src/schedule/{codec.ts,delivery.ts,adapter.ts}`), `scheduledAssistantContext` with immutable `assistant.library.version.<id>.<revision>` admission pinning (`apps/assistant-host/src/assistants/conversation.ts`, `application/assistant.ts`), first-party `list_schedules` (`read_only`) and approval-gated `manage_schedule` (`approval_required` with structured presentation in `LocalToolPermissionPolicy`) tools for ordinary interactive conversations (`apps/assistant-host/src/schedule/tool.ts`, `provider/tool-permission.ts`, `operation-presentation.ts`), and the Assistant selector + row/review labels in `Settings → Schedules` (`packages/assistant-ui/src/ui/settings/{schedule-draft.ts,schedule-form.tsx,schedule-row.tsx,schedules.tsx}`, `i18n/settings.ts`). Frozen checks (`@wanex/assistant`, `@wanex/assistant-host`, `@wanex/assistant-ui`, `@wanex/desktop`, `@wanex/tui`) and suites passed (`@wanex/assistant`: 222; `@wanex/assistant-host`: 833; `@wanex/assistant-ui`: 1,044; `@wanex/desktop`: 343; `test:public-contract-audit`: 9). See implementation/2052-schedules-assistant-binding-and-chat-tool.md.


### Phase 2053 — SubAgent Live Observability & Single-Task Control (Completed)

Enriched `ConversationTask` with live durable tool executions (`tools`), progress `preview`, timing (`createdAt`/`finishedAt`), and `canCancel`, and added verified parent-owned `readChildTaskDetail` and `cancelChildTask` Surface commands (`apps/assistant/src/{conversation/tasks.ts,model.ts,shell.ts,surface/*}`, `apps/assistant-host/src/{agent-tasks/presentation.ts,agent-host/policy.ts}`, `packages/assistant-ui/src/{application/*,ui/conversation/child-tasks.tsx,child-tasks.module.css}`). Single-task cancellation uses durable `backend.commands.cancelConversationOperation` without cancelling siblings or the parent turn; full child session drill-down renders in a pure-Lunar `EditorDialog` without exposing internal child session IDs. Frozen checks and suites passed (`@wanex/assistant`: 222; `@wanex/assistant-host`: 834; `@wanex/assistant-ui`: 1,045; `@wanex/desktop`: 343; `test:public-contract-audit`: 9). See implementation/2053-subagent-live-observability-and-control.md.


### Phase 2054 — Batch Approvals, Session-Scoped Tool & Command-Prefix Rules, & Shortcuts (Completed)

Added optional `rememberRule?: "session_tool" | "session_command_prefix"` on `ResolveTrackedConversationApprovalRequest` (`apps/assistant/src/{conversation/model.ts,conversation/approval.ts,model.ts,shell.ts,surface/input/conversation.ts}`), SQLite-backed per-session approval rules with safe structured argv-prefix derivation and `sessionApprovalPolicy` emitting `authorizationRef: "approval_rule:<id>"` without ever overriding `deny`/`read_only`/`workspace_request_access` (`apps/assistant-host/src/{provider/approval-rules.ts,application/assistant.ts}`), and `Deny all` batch action, session rule buttons, conflict-free `Y`/`N`/`A` approval keyboard shortcuts, and `⌘/` documentation (`packages/assistant-ui/src/{ui/conversation/approval.tsx,ui/conversation/approval.module.css,ui/navigation/shortcuts-dialog.tsx,i18n/conversation.ts,i18n/controls.ts}`). Frozen checks and suites passed (`@wanex/assistant`: 222; `@wanex/assistant-host`: 837; `@wanex/assistant-ui`: 1,047; `@wanex/desktop`: 343; `test:public-contract-audit`: 9). See implementation/2054-batch-and-rule-approvals-with-shortcuts.md.


### Phase 2055 — Interactive Plan Step Editor / Rejection & Complete Goal Configuration Form (Completed)

Added durable conversation-plan revision and explicit rejection without changing `@wanex/app` public SDK types (`packages/app/src/{workflows/plan/read-model.ts,conversation-operation.ts}`, `apps/assistant/src/plan/{model.ts,review.ts}`, `apps/assistant/src/surface/input/plan.ts`), plus an interactive step editor modal (inline title/summary/step edits, reorder up/down, add/remove, Save changes, Save & Implement) and explicit Reject action in `packages/assistant-ui/src/ui/conversation-actions/{plan-actions.tsx,plan-actions.module.css}`. Exposed all backend `StartGoalRequest` fields (`boundaries`, `constraints`, `successCriteria`, `stopPolicy`: `maxAttempts`, `maxConsecutiveBlockedAttempts`, `deadlineAt`) via a pure-Lunar `GoalConfigDialog` (`packages/assistant-ui/src/ui/conversation-actions/{goal-form.tsx,goal-form.module.css,controls.tsx,goal.tsx,panel.tsx}`, `src/ui/shell/app.tsx`, `src/i18n/workflows.ts`). Frozen checks and suites passed (`@wanex/app`: 248, `api:sdk` zero diff; `@wanex/assistant`: 224; `@wanex/assistant-host`: 837; `@wanex/assistant-ui`: 1,050; `@wanex/desktop`: 343; `test:public-contract-audit`: 9). See implementation/2055-plan-step-editor-and-goal-config-form.md.


### Phase 2056 — Team Group Capabilities Closure (Completed)

Completed sidebar group management (`GroupRow` inline rename, Pin/Unpin sorted first via SQLite-persisted `pinnedGroups`, and Close group confirmation across Web and multi-location Desktop `directory.ts`/`product.tsx`), durable SQLite group title persistence (`assistant.team.titles`) via `renameTeamConversation` (`commandCount: 115`), group attachments reusing `team:<conversationId>` draft targeting and immutable `TeamResourceContentPart`s (`AttachmentTray`, `<Paperclip>` picker, drag/drop, clipboard paste), running follow-up queueing (`[data-ui-team-queue]` with Edit/Remove and idempotent auto-dispatch on round settle), and explicit `discussionStyle` switching (`auto` / `sequential` / `independent`) in `TeamComposer` and `apps/assistant-host/src/team/adapter.ts`. Frozen checks (`@wanex/assistant`, `@wanex/assistant-host`, `@wanex/assistant-ui`, `@wanex/desktop`, `@wanex/tui`) and suites passed (`@wanex/assistant`: 224; `@wanex/assistant-host`: 838; `@wanex/assistant-ui`: 1,053; `@wanex/desktop`: 343; `test:public-contract-audit`: 9). Desktop main restart required for backend/Host changes. See implementation/2056-team-group-capabilities.md.


### Phase 2057 — Unified CardFrame & Official A2UI 1.0 Declarative Interactive Cards (Completed)

Added pure A2UI 1.0 schema normalization, 14-component Lunar catalog validation (`Stack`/`Row`/`Column`, `Grid`, `Card`, `Tabs`, `Divider`, `Text`, `Metric`, `Badge`, `Table`, `Chart`, `TextField`, `Select`, `Checkbox`/`Toggle`, `Slider`, `Button`), immutable `@path`/JSON-pointer reactivity, deterministic text fallback, and bounded action formatting in `@wanex/assistant/ui-cards` (`apps/assistant/src/ui-cards/a2ui.ts`). Added first-party read-only `render_ui_card` tool (`apps/assistant-host/src/ui-cards/tool.ts`) persisting immutable SQLite `Resource` records (`kind: "artifact"`, `mediaType: "application/vnd.a2ui+json"`), label projection in `packages/app/src/read-model.ts`, and preview delivery policy (`apps/assistant-host/src/resources/policy.ts`). Implemented unified pure-Lunar `CardFrame`, `CardInteractionContext`, `PopoutCardContext`, SVG `A2uiChart`, and SHA-256-verified `A2uiCard` (`packages/assistant-ui/src/ui/cards/*`), wired inline in `ResourceCard`, full-size in Workbench `ResultsReader`, and as clean `[Interactive Card: ...]` fallback in `@wanex/tui`. Frozen checks and suites passed (`@wanex/app`: 248, `api:sdk` zero diff; `@wanex/assistant`: 229; `@wanex/assistant-host`: 840; `@wanex/assistant-ui`: 1,056 with 0 Lunar token violations; `@wanex/tui` check + 13 localization tests; `test:public-contract-audit`: 9). See implementation/2057-a2ui-interactive-cards-and-card-frame.md.


### Phase 2058 — Desktop Pop-out Detached Card Windows (Completed)

Added Main-owned `DesktopCardPopoutManager` and typed IPC bridge (`apps/desktop/src/cards/{bridge.ts,manager.ts}`, `preload.ts`, `main.ts`) supporting lightweight floating detached card windows (`520 × 620`, `sandbox: true`, `contextIsolation: true`, identical origin/navigation/webview locks) sharing the existing single main Host and `ResourceDelivery`. Includes `(sessionId, resourceId, sha256)` deduplication, max `6` open pop-outs, Pin/Unpin (`Always on Top`), strict main-vs-popout `webContents` sender authorization, automatic cleanup on main window close & shutdown, and pure-Lunar `<CardPopoutView />` (`apps/desktop/src/renderer/cards/popout-view.tsx`, `entry.tsx`, `product.tsx`, `styles.css`). Frozen checks and suites passed (`@wanex/assistant-ui` `build:browser`/`check`/Lunar token audit 0 violations; `@wanex/desktop`: 346/346 incl. `card-popout.test.ts` 3/3 & `packaging-policy.test.mjs` 40/40; `test:public-contract-audit`: 9). See implementation/2058-desktop-popout-card-windows.md.


### Phase 2059 — Official MCP Apps (`ext-apps` / `ui://`) Host Layer (Completed)

Implemented official MCP Apps (`ext-apps` / `ui://`) discovery and immutable bundle publication in `@wanex/mcp` (`packages/mcp/src/client/runtime-client.ts`), envelope validation and strict `default-src 'none'` CSP / Lunar theme token injection in `@wanex/assistant/ui-cards` (`apps/assistant/src/ui-cards/mcp-app.ts`), title projection in `packages/app/src/read-model.ts`, preview delivery allowlist in `apps/assistant-host/src/resources/policy.ts`, and opaque `sandbox="allow-scripts"` `McpAppCard` with JSON-RPC 2.0 `postMessage` bridge (`ui/initialize`, `tool-input`, `tool-result`, `host-context-changed`, `size-changed`, `ui/message`, `ui/open-link`, policy-governed `tools/call`) wired into `CardFrame`, `ResourceCard`, `ResultsReader`, Desktop `CardPopoutView`, and `@wanex/tui`. Frozen checks and suites passed (`@wanex/mcp`: 30/30; `@wanex/app`: `api:sdk` zero diff; `@wanex/assistant-ui`: 0 Lunar token violations, `mcp-app-card.test.tsx` PASS; `@wanex/desktop`: `check` + `card-popout.test.ts` PASS; `test:public-contract-audit`: 9). See implementation/2059-mcp-apps-host-layer.md.


### Phase 2060 — Controlled Escape Hatch: Immutable HTML Artifact Sandbox Cards (Completed)

Added controlled HTML Artifact escape hatch (`apps/assistant/src/ui-cards/html-artifact.ts`, `apps/assistant-host/src/ui-cards/html-artifact-tool.ts`, `packages/assistant-ui/src/ui/cards/html-artifact-card.tsx`): read-only `create_html_artifact` tool validates HTML (`≤ 256 KiB`) and persists immutable SQLite `Resource` (`kind: "artifact"`, `mediaType: "text/html"`), leaving delivered workspace `document`-kind `.html` files unaffected. `HtmlArtifactCard` renders inside shared `CardFrame` via SHA-256-verified preview delivery in an opaque zero-network iframe (`sandbox="allow-scripts"`, CSP `default-src 'none'`), injecting read-only Lunar CSS custom properties and a frozen `window.wanexCard` bridge (`emit`/`resize`/`getState`/`setState`) with zero tool invocation or host API access; integrated into `ResourceCard`, Workbench `ResultsReader`, Desktop `CardPopoutView`, and `@wanex/tui`. Single frozen verification across all affected packages passed (`@wanex/mcp`: 30; `@wanex/app`: 248, `api:sdk` zero diff; `@wanex/assistant`: 234; `@wanex/assistant-host`: 842; `@wanex/assistant-ui`: 1,060 with 0 Lunar token violations; `@wanex/desktop`: 346 incl. `packaging-policy.test.mjs` 40/40; `@wanex/tui` check + 13 localization tests; `test:public-contract-audit`: 9). Desktop main restart required for Host/Electron changes. See implementation/2060-html-artifact-sandbox-cards.md.


### Phase 2061 — A2UI Tool Schema Precision, Batch Validation & Canonicalization (Completed)

Improved one-shot `render_ui_card` reliability after live testing: added explicit per-component property schemas in `apps/assistant-host/src/ui-cards/tool.ts`, replaced fail-fast single-error throws with batched multi-issue validation in `apps/assistant/src/ui-cards/a2ui.ts`, and added clean ingestion canonicalization (`componentId` → `childId`, auto-derived tab `id`, `path` → `bind`, standalone `@path`/`/path` binding promotion on `Metric`/`Text`/`Badge`, binding strings on `Table.rows`/`Chart.data` → `rowsBind`/`dataBind`, and string `Select.options`) while keeping all security boundaries intact. Frozen checks and suites passed (`@wanex/assistant`: 236; `@wanex/assistant-host`: check + focused 6; `@wanex/assistant-ui`: `build:browser` + check + `a2ui-cards.test.tsx` 3; `test:public-contract-audit`: 9). Desktop main restart required for Host tool schema update. See implementation/2061-a2ui-tool-schema-batch-validation-canonicalization.md.


### Phase 2062 — Cross-Platform Lunar Card Primitives, One-Shot Lock & Action User Bubbles (Completed)

Replaced native `<select>`, checkbox-toggle, and default range controls in `A2uiCard` with Wanex's cross-platform Lunar `Select` (`@base-ui/react`), Lunar `Switch`, and custom pure-Lunar `Checkbox`/`Slider` (`packages/assistant-ui/src/ui/cards/{a2ui-card.tsx,a2ui-card.module.css}`). Added `Button.once?: boolean` (`submitMode` alias) in `apps/assistant/src/ui-cards/a2ui.ts` and `apps/assistant-host/src/ui-cards/tool.ts` with immediate + durable transcript-derived `submittedCardKeys` locking (`packages/assistant-ui/src/ui/{cards/card-context.tsx,shell/app.tsx}`) so one-shot decision cards lock controls cleanly across session switches and restarts. Added `extractA2uiSummaryEntries`, `parseCardActionMessage` (`apps/assistant/src/ui-cards/card-action.ts`), and pure-Lunar `CardActionBubble` (`packages/assistant-ui/src/ui/cards/card-action-bubble.tsx`, wired in `conversation/timeline.tsx`) rendering clean label-value chips in user bubbles while preserving full structured JSON for model replay. Frozen checks and suites passed (`@wanex/assistant`: 237; `@wanex/assistant-host`: check + 2; `@wanex/assistant-ui`: `build:browser` + check + 1,061 with 0 Lunar token violations; `@wanex/desktop`: check + 43 incl. `packaging-policy.test.mjs` 40/40; `test:public-contract-audit`: 9). Desktop restart required for Host tool schema update. See implementation/2062-card-lunar-primitives-once-submission-action-bubble.md.


### Phase 2063 — Dedicated Opaque Card Sandbox Document (`/assets/card-sandbox.html`) (Completed)

Fixed HTML Artifact and MCP App cards rendering unstyled DOM with blank canvases in Chromium/Electron: `iframe srcdoc` inherited the main Wanex document's strict `script-src 'self'; style-src 'self'` CSP, blocking all inline styles and scripts. Added dedicated Host endpoint `GET /assets/card-sandbox.html` (`apps/assistant-host/src/web-host/{response.ts,router.ts}`, proxied in `scripts/toolchain/renderer-dev.mjs`) serving its own opaque HTTP CSP (`default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; img-src data: blob:; font-src data:; sandbox allow-scripts`) without relaxing the main app CSP, switched `HtmlArtifactCard` and `McpAppCard` to `src="/assets/card-sandbox.html"` with the one-time `wanex.sandbox.ready` → `wanex.sandbox.load` handshake, and added automatic `ResizeObserver` height syncing (`apps/assistant/src/ui-cards/html-artifact.ts`). Frozen checks and suites passed (`@wanex/assistant`: 5; `@wanex/assistant-host`: 3; `@wanex/assistant-ui`: 5 with 0 Lunar token violations; `@wanex/desktop`: 3; `test:public-contract-audit`: 9). Desktop restart required. See implementation/2063-card-sandbox-dedicated-csp-frame.md.


### Phase 2064 — Frameless Detached Pop-out Chrome & Resolved Lunar Sandbox Theme Sync (Completed)

Eliminated triple-nested chrome in Desktop card pop-out windows and fixed light/dark theme mismatch in both detached windows and sandboxed HTML/MCP cards. Enabled macOS `hiddenInset` integrated titlebar on pop-out `BrowserWindow`s (`apps/desktop/src/main.ts`), collapsed duplicate headers/borders into a single unified bar (`apps/desktop/src/renderer/cards/popout-view.tsx`, `styles.css`), and added `detached` frameless mode on `CardFrame`, `A2uiCard`, `McpAppCard`, and `HtmlArtifactCard` (`packages/assistant-ui/src/ui/cards/*`). Propagated active `theme`/`palette` on `PopoutCardTarget` (`card-context.tsx`, `apps/desktop/src/cards/bridge.ts`) and replaced raw custom-property string reads in `sandbox-theme.ts` with real computed color probing + `MutationObserver`-backed `useLunarSandboxTheme()` so `light-dark(...)` and `color-mix(...)` always resolve into concrete colors consumable by Canvas and sandboxed iframes. Frozen checks and suites passed (`@wanex/assistant-ui`: `build:browser` + `check` + 9 focused tests with 0 Lunar token violations; `@wanex/desktop`: `check` + 43 incl. `packaging-policy.test.mjs` 40/40; `test:public-contract-audit`: 9). Desktop restart required. See implementation/2064-popout-frameless-chrome-and-sandbox-theme-resolution.md.



### Phase 2065 — Editorial Frameless Cards, Hover Action Pill, Docked Workbench Card Pane & Chromeless Pop-out (Completed)

Redesigned all three Generative UI card display surfaces for calm editorial craft without adding packages or a tiling window manager: removed permanent grey headers, protocol badges, and inner iframe double-borders on inline `CardFrame` cards in favor of a single-layer `--radius-card` paper surface with a floating hover/focus/coarse-pointer action pill (`packages/assistant-ui/src/ui/cards/{card-frame.*,a2ui-card.*,html-artifact-card.tsx,mcp-app-card.tsx,sandbox-card.module.css}`); upgraded Workbench `ResultsReader` to dock expanded cards framelessly (`detached`) with a header Pop-out action (`packages/assistant-ui/src/ui/resources/{reader.tsx,reader.module.css}`); converted Desktop detached card windows to truly chromeless `frame: false` (`hasShadow: true`, `roundedCorners: true`) with zero visible chrome at rest, a fixed hover-reveal drag/pill overlay (`Return to app`, `Pin`, `Close`), and sender-verified `returnToApp` IPC (`apps/desktop/src/{cards/*,preload.ts,main.ts,renderer/cards/popout-view.tsx,renderer/styles.css}`); and added light/dark editorial data palette tokens (`--c-1`..`--c-5`) and craft guidance to HTML artifacts (`apps/assistant/src/ui-cards/html-artifact.ts`, `apps/assistant-host/src/ui-cards/html-artifact-tool.ts`). Single frozen verification passed (`@wanex/assistant`: 11 focused; `@wanex/assistant-host`: 3 focused; `@wanex/assistant-ui`: 104/104 files, 1,062/1,062 tests incl. `lunar-tokens.test.ts` 0 violations; `@wanex/desktop`: 54/54 files, 346/346 tests incl. `packaging-policy.test.mjs` 40/40; `test:public-contract-audit`: 9/9). Desktop restart required. See implementation/2065-editorial-frameless-cards-hover-chrome-and-chromeless-popout.md.

- Follow-up fix for Phase 2065: bridged verified pointer presence (`wanex.card.hover`) out of opaque `sandbox="allow-scripts"` HTML/MCP iframes (`apps/assistant/src/ui-cards/{html-artifact.ts,mcp-app.ts}`, `packages/assistant-ui/src/ui/cards/{card-frame.*,html-artifact-card.tsx,mcp-app-card.tsx}`) into both inline `CardFrame` (`data-hovered="true"`) and Desktop `CardPopoutView` (`data-controls-visible="true"` with 160ms leave-grace anti-flicker), and unified the pop-out hover pill (`Return to app`, `Pin`, `Close`) at top-right so it never covers top-left card titles. Frozen verification passed (`@wanex/assistant`: 5 focused; `@wanex/assistant-ui`: `build:browser` + `check` + 9 focused incl. `lunar-tokens.test.ts` 0 violations; `@wanex/desktop`: `check` + 346/346; `test:public-contract-audit`: 9/9).

- Follow-up fix 2 for Phase 2065: fixed React `useEffect` hover-reset race when parent shells (`CardPopoutView` / `AppView`) re-render on hover (`html-artifact-card.tsx` and `mcp-app-card.tsx` now read transient context from refs so their message bridge depends strictly on `[html, srcDoc]` / `[doc, srcDoc]`; `popout-view.tsx` memoizes `cardInteraction` and `cardResource` with `16px` right scrollbar clearance; iframe hover script re-confirms `pointermove` every 400ms for self-healing; added parent re-render regression test in `html-artifact-card.test.tsx`). Frozen verification passed (`@wanex/assistant`: 5; `@wanex/assistant-ui`: `build:browser` + `check` + 10 focused incl. `lunar-tokens.test.ts`; `@wanex/desktop`: `check` + 346/346; `test:public-contract-audit`: 9/9).

- Follow-up fix 3 for Phase 2065: replaced `:focus-within` with `:has(:focus-visible)` in `card-frame.module.css` and `apps/desktop/src/renderer/styles.css` so mouse clicks never pin floating pills open; added `document mouseleave` and `window mouseout`/`pointerout (!relatedTarget)` exit hooks in `html-artifact.ts`, `mcp-app.ts`, `html-artifact-card.tsx`, `mcp-app-card.tsx`, and `popout-view.tsx`, removing `.card-popout-shell`-level hover over `-webkit-app-region: drag`. Frozen verification passed (`@wanex/assistant`: 5; `@wanex/assistant-ui`: `build:browser` + `check` + 10 focused incl. `lunar-tokens.test.ts`; `@wanex/desktop`: `check` + 346/346; `test:public-contract-audit`: 9/9).

- Follow-up fix 4 for Phase 2065: added sender-verified OS cursor bounds IPC `DESKTOP_CARDS_IPC.isPointerInside` (`apps/desktop/src/{cards/bridge.ts,cards/manager.ts,preload.ts,main.ts}`, consumed in `popout-view.tsx` strictly while `controlsVisible === true`, 0 idle timers) so macOS frameless OOPIF exits always hide the overlay within ≤200ms; injected Wanex Lunar transparent-track thin pill scrollbars into `html-artifact.ts` and `mcp-app.ts` with Chromium 121+ `@supports not selector(::-webkit-scrollbar)` guard. Frozen verification passed (`@wanex/assistant`: 5; `@wanex/assistant-ui`: `build:browser` + `check` + 10 focused incl. `lunar-tokens.test.ts`; `@wanex/desktop`: `check` + 346/346; `test:public-contract-audit`: 9/9). Desktop restart required.



### Phase 2066 — Scheduled Turns Public Query & Read-Only Card Tools (Completed)

Fixed scheduled tasks (`origin.kind === "scheduler"` with a valid `scheduleId` `sourceRef`) missing built-in public query tools such as `weather_forecast` (`apps/assistant-host/src/application/assistant.ts`). Scheduled turns now compose read-only public query tools (`weather_forecast`, `web_fetch` strictly scoped to URLs in the schedule prompt or same-turn search results, and `web_search` when configured) authorized via `publicQueryPolicy` without interactive approval stalls, plus read-only presentation tools (`render_ui_card`, `create_html_artifact`), while strictly keeping local filesystem authority (`workspace_*`, `executionEnvironment`), personal memory, schedule mutation (`manage_schedule`, `list_schedules`), and blocking `request_user_input` excluded. Added end-to-end `submitScheduledTick` acceptance coverage in `apps/assistant-host/test/workspace-host.test.ts`. Single frozen verification passed (`@wanex/assistant-host` check + 4/4 files, 111/111 tests; `@wanex/desktop` check; `test:public-contract-audit` 9/9). Desktop restart required. See implementation/2066-scheduled-turns-public-query-and-card-tools.md.



### Phase 2067 — Schedule Status After Manual Run Following Settled Occurrence (Completed)

Fixed recurring schedules getting stuck in `state: "running"` (`正在运行`) whenever a manual `Run now` (`runNow`) ran after an already-settled scheduled occurrence (`apps/assistant-host/src/schedule/status.ts`). `readStatus()` previously checked `latestOutcome?.occurrenceAt === plan.due.occurrenceAt`, which became `false` once a later manual occurrence superseded `latestOutcome`; it now checks the exact scheduled occurrence record via `localScheduleOccurrenceKey({ scheduleId, definitionRevision, occurrenceAt })` (`isScheduledOccurrenceSettled`), matching `claimOccurrence` 1-to-1. Added regression coverage in `apps/assistant-host/test/schedule-delivery.test.ts`. Single frozen verification passed (`@wanex/assistant-host` check + 3/3 schedule files, 19/19 tests; `@wanex/desktop` check; `test:public-contract-audit` 9/9). Desktop restart required. See implementation/2067-schedule-status-manual-run-due-settlement.md.


### Phase 2068 — Native Region Screenshot Capture & Spotlight Floating Quick Ask Window (Completed)

Added native region screenshot capture (`apps/desktop/src/quick-ask/capture.ts`, macOS `/usr/sbin/screencapture -i -x` with upfront `systemPreferences.getMediaAccessStatus("screen")` permission check and System Settings deep-link, clean `Esc` cancellation, `MAX_CONVERSATION_ATTACHMENT_BYTES` enforcement, guaranteed `finally` temp-dir cleanup, and cross-platform `desktopCapturer` fallback) and a single reusable, chromeless (`frame: false`), always-on-top, `skipTaskbar` Spotlight Floating Quick Ask window (`apps/desktop/src/quick-ask/{bridge.ts,manager.ts}`, `preload.ts`, `main.ts`, `renderer/quick-ask/quick-ask-view.tsx`, `renderer/entry.tsx`, `renderer/product.tsx`, `renderer/styles.css`) sharing the existing local Assistant Host process. Added strict `webContents` sender authorization across all 7 Quick Ask IPC channels, global shortcuts (`Alt+Shift+Space` Quick Ask, `CommandOrControl+Shift+X` Capture Screen to Ask) and localized Tray/File menu items (`apps/desktop/src/tray.ts`, `localization/{resources.ts,native.ts}`), live SSE streaming Markdown preview (`ConversationRichText`), model switcher, clipboard paste / file attach / screenshot thumbnails, and one-click **"Open in Wanex"** handoff to the exact persisted session in the main window. Added optional `ScreenCaptureContext` to `@wanex/assistant-ui/client` (`packages/assistant-ui/src/ui/composer/{capture-context.tsx,controls.tsx}`, `i18n/controls.ts`) surfacing **"Capture screen" / "区域截屏"** in `ComposerAddMenu` when provided. Single frozen revision verification passed: `@wanex/assistant-ui` check + 105/105 test files (1,065/1,065 tests, 0 Lunar token violations), `@wanex/desktop` check + 55/55 test files (356/356 tests incl. `quick-ask.test.ts`, `tray.test.ts`, `packaging-policy.test.mjs`), and `test:public-contract-audit` (9/9). Desktop main restart required for Main process / preload changes. See implementation/2068-region-screenshot-and-spotlight-quick-ask.md.

- Follow-up fix for Phase 2068: fixed macOS Dock icon and Menu Bar disappearing by replacing `setVisibleOnAllWorkspaces(true, { visibleOnFullScreen: true })` with `{ skipTransformProcessType: true }` (avoiding Electron's `UIElement` process-type transform) and omitting `skipTaskbar` on `darwin`; authorized Quick Ask `mainFrame` for read-only `localization.readState`; allowed macOS first-run `screencapture -i -x` invocation before returning `permission_denied`; and redesigned `QuickAskView` into a clean, borderless Lunar floating composer (`104px` resting height, no global textarea blue focus box, native unclipped model picker, `--ink` `ArrowUp` send button). Verified (`lunar-tokens.test.ts` 0 violations, `@wanex/desktop` 55/55 files / 357 tests, `audit-public-contracts` 9/9).

- Positioning refinement for Phase 2068: extracted `resolveQuickAskBounds` (`24%` Spotlight upper-center on active cursor display), remembered user-dragged position per display via `moved` guarded against programmatic `setBounds`, and kept the top edge anchored during downward reply growth. Verified (`@wanex/desktop` 55/55 files / 358 tests, `audit-public-contracts` 9/9).


### Phase 2069 — Voice Input (`audio.transcribe` + Composer & Quick Ask Microphone Recording) (Completed)

Added Assistant Host audio transcription (`apps/assistant-host/src/provider/audio-transcription.ts`, `web-host/routes/audio-transcription.ts`, `POST /wanex/assistant/audio-transcribe` protected by `hostSessionToken`) preferring explicit `audio.transcribe` endpoints and falling back to configured `openai` (`whisper-1`) or `openai-compatible` connections with `SecretResolverPort` (`reveal()`/`dispose()`), 25 MiB limit, and 60s timeout; updated `Permissions-Policy` in `web-host/response.ts` to `"camera=(), microphone=(self), geolocation=()"`. Added optional `Client.transcribeAudio` (`packages/assistant-ui/src/client/{contracts.ts,http-client.ts,browser-entry.tsx}`, `apps/desktop/src/renderer/entry.tsx`), shared `useVoiceInput` hook (`packages/assistant-ui/src/ui/composer/use-voice-input.ts`) with unconditional `MediaStreamTrack` cleanup, pure-Lunar `<ComposerVoiceControl />` / `<ComposerVoiceNotice />` in `AppView` (`ui/shell/app.tsx`) and Desktop `QuickAskView` (`apps/desktop/src/renderer/quick-ask/quick-ask-view.tsx`), and strict audio-only `"media"` Desktop permission policy (`apps/desktop/src/{window-policy.ts,main.ts}`, camera `"video"` still denied, macOS `askForMediaAccess("microphone")` on first use). Single frozen verification passed: `@wanex/assistant-host` check + `audio-transcription`/`web-host` (31/31), `@wanex/assistant-ui` check + 106/106 files / 1,069 tests (0 Lunar token violations), `@wanex/desktop` check + 55/55 files / 359 tests (incl. `packaging-policy.test.mjs`), `test:public-contract-audit` (9/9). Desktop main restart required for Host route and permission handler changes. See implementation/2069-voice-input-audio-transcribe.md.

- Course correction (Phase 2069-R): replaced OpenAI-only implicit fallback with SQLite-persisted (`assistant.voice_transcription.config.v1`) + keychain-backed decoupled voice transcription configuration (`GET`/`PUT`/`POST /wanex/assistant/audio-transcribe`) supporting both OpenAI-compatible (`/audio/transcriptions` with custom model ID and credential-free loopback local servers) and native Google Gemini inline audio (`generateContent`), added pre-flight readiness checks before `getUserMedia()` with 1-click "Configure" jump to `Settings → Models`, and added a pure-Lunar `VoiceInputSettingsCard` in `Settings → Models` with 5 quick-fill presets (SiliconFlow Free SenseVoice, Groq Whisper Turbo, OpenAI, Google Gemini, Local Whisper/SenseVoice). Single frozen verification passed (`@wanex/assistant-host` 31/31, `@wanex/assistant-ui` 106/106 files / 1,070 tests / 0 Lunar token violations, `@wanex/desktop` 55/55 files / 359 tests, `audit-public-contracts` 9/9).

- UI/UX Craft & Progressive Disclosure Polish (Phase 2069-R): integrated Voice Input directly into `默认与用途` (`Defaults and purposes`) with a concise user-facing subtitle, green readiness dot, and friendly `model · provider` pill opening a Lunar `EditorDialog`; Auto mode displays a live status card (`已就绪` / `暂无可用的已连接服务` + 1-click `去配置`); Custom mode uses a tactile 3×2 Lunar visual service card grid (`硅基流动` / `Groq` / `OpenAI` / `Gemini` / `本机服务` / `其他接口`) with progressive disclosure (cloud presets ask only for API key with origin-scoped `已保存` badge and tuck model/URL/protocol under a collapsed Lunar `<Disclosure>` `高级选项`; local preset surfaces URL + model; custom exposes all fields); clicking `前往配置` from the composer deep-links directly into the Voice Input `EditorDialog` (`selectionRequest.focus = "voice-input"`). Single frozen verification passed (`@wanex/assistant-ui` 106/106 files / 1,071 tests / 0 Lunar token violations, `@wanex/desktop` build + check + 55/55 files / 359 tests, `audit-public-contracts` 9/9). Renderer-only polish; no backend restart required.

- Follow-up Craft, Brand SVG & Late-2026 Model Currency Fix (Phase 2069-R): removed redundant `.tray` wrapper around `.voiceAutoCard` inside `EditorDialog` (single flat `--tray` surface; `.voiceAdvanced` also uses `--tray`); embedded verbatim monochrome SVG marks from Wanex's pinned LobeHub `lobe-icons` v6.0.0 commit (`8a1b2821bb768c484fe8da20c5e1838b6bf551a9`) for `siliconcloud`, `groq`, and `gemini` (`provider-mark.tsx` + `assets/provider-marks/README.md` SHA-256 provenance + test hash checks, upgrading `google` from plain `"G"` to the Gemini star SVG); updated deprecated/outdated STT defaults in UI presets and `apps/assistant-host/src/provider/audio-transcription.ts` to late-2026 models (`gpt-transcribe` for OpenAI, `gemini-3.5-transcribe` with dedicated audio-only `inline_data` payload for Gemini; confirmed SiliconFlow `FunAudioLLM/SenseVoiceSmall` and Groq `whisper-large-v3-turbo` current). Single frozen verification passed (`@wanex/assistant-host` 32/32, `@wanex/assistant-ui` 106/106 files / 1,071 tests / 0 Lunar token violations, `@wanex/desktop` build + check + 55/55 files / 359 tests, `audit-public-contracts` 9/9). Desktop main restart required for backend `audio-transcription.ts` updates.

- Follow-up Protocol Scope & Jump-Free Dialog Layout Fix (Phase 2069-R): restricted the `协议` (`OpenAI 兼容` / `Gemini`) selector strictly to `其他接口` (`custom`), removing it from all 5 fixed-protocol presets (`硅基流动` / `Groq` / `OpenAI` / `Gemini` / `本机服务`); paired `基础 URL` + `模型 ID` side-by-side in `.voiceFieldPair` and anchored `.voiceFieldsPanel` (`min-height: 236px` on desktop with `voice-panel-in` opacity fade, reduced-motion safe) so switching across all 6 service cards keeps the modal frame completely stationary. Single frozen verification passed (`@wanex/assistant-ui` 106/106 files / 1,071 tests / 0 Lunar token violations, `@wanex/desktop` build + check + 55/55 files / 359 tests, `audit-public-contracts` 9/9).


### Phase 2070 — Mobile Installable PWA + Secure LAN Pairing (Completed)

Added full installable Mobile PWA support (`apps/assistant-host/src/web-host/pwa-assets.ts`, `browser-client.ts`, `response.ts`, `router.ts`, `packages/assistant-ui/src/client/browser-entry.tsx`, `packages/assistant-ui/src/ui/{shell,settings}/styles.module.css`): serves `/manifest.webmanifest`, Wanex Crescent Moon `/assets/icon.svg`, deterministic pure-Node-zlib raster PNGs (`180×180`, `192×192`, `512×512`), safe pass-through offline-fallback `/sw.js` (never caches authenticated APIs/SSE/session HTML), `viewport-fit=cover` + `env(safe-area-inset-*)` mobile safe areas, and CSP `manifest-src 'self'; worker-src 'self'`. Added opt-in LAN Mobile Access (`apps/assistant-host/src/web-host/mobile-access.ts`, wired in `application/start.ts` & `model.ts`): disabled by default, persists config and SHA-256-hashed device tokens in SQLite `CoreStore` (never plaintext), mints single-use 5-minute QR `#token` + 6-digit pairing challenges (5-attempt brute-force lockout), enforces live device cookie + per-device HMAC CSRF token with least-privilege route scoping (omits host provider/MCP/skill/catalog mutation routes; voice route is read/transcribe-only), and closes active SSE streams immediately upon device revocation. Added Desktop IPC (`apps/desktop/src/mobile/{bridge.ts,ipc.ts}`, `main.ts`, `preload.ts`), zero-dependency ISO 18004 QR SVG encoder (`apps/desktop/src/renderer/server/qr-svg.ts`), and Lunar **Mobile access (`手机访问`)** section inside `Settings → Connections` (`mobile-access.tsx`, `connections.tsx`, `product.tsx`, `entry.tsx`, `styles.css`, `localization/resources.ts`). Single frozen verification passed: `@wanex/assistant-host` check + 34/34 (`mobile-access`, `web-host`, `audio-transcription`), `@wanex/assistant-ui` check + 106/106 files / 1,071 tests (0 Lunar token violations), `@wanex/desktop` build + check + 56/56 files / 362 tests (`mobile-access` 3/3, `connections-section` 18/18, `packaging-policy` 40/40), `test:public-contract-audit` (9/9). Desktop main restart required. See implementation/2070-mobile-pwa-and-lan-pairing.md.


### Phase 2071-A — Multi-Platform IM Channels Foundation + WeChat (iLink Native QR) + Telegram (Bot API + QR Owner Pairing) (Completed)

Built Wanex's unified, zero-new-package, zero-new-dependency IM channel architecture (`apps/assistant-host/src/channels/{model,store,bridge,manager,index}.ts`, `adapters/{wechat-ilink,telegram}.ts`, `web-host/routes/channels.ts`, wired in `application/start.ts` & `web-host/*`): SQLite CAS persistence (`assistant.channels.{records,routes,cursors}.v1`), keychain-only secrets via `SecretStorePort` / `SecretResolverPort` (`reveal()`/`dispose()`), local host session-token enforcement on `/wanex/assistant/channels` (strictly omitted from LAN `mobile-access.ts`), default `owner_only` DM protection, canonical `Shell` session bridge with `/new` reset, WeChat iLink native in-app QR onboarding (`get_bot_qrcode` → `get_qrcode_status` → `getupdates` → `sendmessage` echoing `context_token` + `X-WECHAT-UIN`, plus `errcode: -14` clean `session_expired` handling), and Telegram Bot API guided setup (`getMe` → single-use 128-bit QR deep-link + 6-digit owner pairing → throttled streaming replies → group `@mention` opt-in → owner-gated `InlineKeyboardMarkup` tool approval callbacks). Shared the zero-dependency ISO 18004 QR SVG encoder (extended to Version 14-M / 362 bytes) from `@wanex/assistant-ui/client` (`ui/primitives/qr-svg.ts`, reused by Desktop `qr-svg.ts`) and added the pure-Lunar **Channels (`消息频道`)** Settings page (`packages/assistant-ui/src/ui/settings/{channels.tsx,channels.module.css,channel-mark.tsx,page.tsx}`, `assets/channel-marks/README.md` with Simple Icons v16.38.1 CC0-1.0 SHA-256 provenance, `client/{contracts,http-client,browser-entry}.*`, `apps/desktop/src/renderer/entry.tsx`). Single frozen verification passed: `@wanex/assistant-ui` `build:browser --check` + `check` + 107/107 files / 1,076 tests (0 Lunar token violations), `@wanex/assistant-host` `check` + 93/93 files / 855 tests (`channels.test.ts` 3/3), `@wanex/desktop` `build` + `check` + 56/56 files / 362 tests (`packaging-policy` 40/40), `test:public-contract-audit` (9/9). Desktop main restart required. See implementation/2071-im-channels-foundation-wechat-telegram.md.


### Phase 2071-B — Feishu/Lark, WeCom (AIBot), DingTalk (Stream), and QQ Official Bot WebSocket Channels (Completed)

Completed the full 6-platform outbound WebSocket IM channel suite with zero new packages and zero new npm dependencies (`apps/assistant-host/src/channels/adapters/{ws,feishu-pbbp2,feishu,wecom,dingtalk,qq}.ts`, wired in `channels/{model,store,manager,index}.ts`, `web-host/routes/channels.ts`): hand-verified zero-dep `pbbp2.Frame` protobuf codec + multi-fragment assembler for Feishu/Lark (`open.feishu.cn` / `open.larksuite.com`), WeCom AIBot `wss://openws.work.weixin.qq.com` native streaming (`aibot_respond_msg` `finish: false/true` + `aibot_send_msg` proactive push), DingTalk Stream (`/v1.0/gateway/connections/open`, immediate `CALLBACK` ACK, `sessionWebhook` Markdown replies, OAuth2 batchSend), and QQ Official Bot Gateway (`OpCode 10/2/1/0`, `intents: 1 << 25`, C2C/group replies with incrementing `msg_seq`). All 4 platforms store multi-field credentials exclusively in `SecretStorePort`, enforce `owner_only` default DM protection via single-use 6-digit owner pairing (10-min TTL, 5-attempt lockout), and remain strictly scoped to the local host session-token route (never exposed on LAN `mobile-access.ts`). Upgraded Lunar **Channels (`消息频道`)** (`packages/assistant-ui/src/ui/settings/{channels.tsx,channels.module.css,channel-mark.tsx}`, `assets/channel-marks/README.md`, `i18n/settings.ts`, `client/{contracts,http-client}.ts`) to a 3×2 platform grid with verified first-party monochrome SVG marks (WeChat Simple Icons CC0, WeCom TDesign MIT, Feishu IconPark Apache-2.0, DingTalk Ant Design MIT, QQ Simple Icons CC0, Telegram Simple Icons CC0) and a jump-free (`min-height: 312px`) 2-step QR-guided setup + 6-digit pairing dialog with Feishu/Lark region toggle. Single frozen verification passed: `@wanex/assistant-ui` `build:browser --check` + `check` + 107/107 files / 1,077 tests (`channels-section.test.tsx` 6/6, 0 Lunar token violations), `@wanex/assistant-host` `check` + 93/93 files / 859 tests (`channels.test.ts` 7/7), `@wanex/desktop` `build` (`fileCount: 20`, `bytes: 14460126`, `hasNodeModules: false`) + `check` + 56/56 files / 362 tests (`packaging-policy` 40/40), `test:public-contract-audit` (9/9). Desktop main restart required. See implementation/2072-im-channels-feishu-wecom-dingtalk-qq.md.


### Phase 2071-C — Schedule Proactive Push to Connected IM Channels (Completed)

Wired automatic, at-most-once proactive delivery of completed Scheduled Task runs to connected IM channels with zero lower-layer changes (`@wanex/assistant/schedule` remains channel-agnostic) and zero new packages/dependencies. Host (`apps/assistant-host/src/channels/{model,store,manager,index}.ts`, `web-host/routes/channels.ts`, `application/{assistant,start}.ts`) persists schedule-to-channel bindings and a bounded 128-entry `deliveredTurnIds` ring in SQLite CAS (`assistant.channels.schedule-pushes.v1`), subscribes to terminal `turn_schedule_*` lifecycle signals, matches the exact `LocalScheduleOccurrenceRecord` by `turnId` across all 3 session policies (`isolated` / `new_each_run` / `reuse`), reads canonical assistant replies via `CoreStore.listSessionMessages({ sessionId, turnIds: [turnId] })` (preferring `final_answer` and excluding `internal` / `provider_replay_only` parts), reuses unified `deliverProactiveText` across Telegram/Feishu/Lark/WeCom/DingTalk/WeChat, skips cancelled turns and paused channels, pushes concise error notices on failed runs without reply text, and auto-cleans bindings on `disconnectChannel`. Lunar Schedules UI (`packages/assistant-ui/src/client/{contracts,http-client}.ts`, `ui/settings/{page,schedules,schedule-draft,schedule-form,schedule-row,schedules.module.css}`, `i18n/settings.ts`) progressively surfaces **推送到频道 (`Deliver to channel`)** inside `ScheduleForm` only when push-capable connected channels exist (excluding passive-only QQ), persists/clears bindings alongside schedule mutations, and renders a compact monochrome `ChannelMark` + label badge on bound `ScheduleRow` items. Single frozen verification passed: `@wanex/assistant-ui` `build:browser --check` + `check` + 107/107 files / 1,078 tests (`schedule-ux.test.tsx` 4/4, `channels-section.test.tsx` 6/6, 0 Lunar token violations), `@wanex/assistant-host` `check` + 93/93 files / 860 tests (`channels.test.ts` 8/8), `@wanex/desktop` `build` (`fileCount: 20`, `bytes: 14471638`, `hasNodeModules: false`) + `check` + 56/56 files / 362 tests (`packaging-policy` 40/40), `test:public-contract-audit` (9/9). Desktop main restart required. See implementation/2073-schedule-proactive-channel-push.md.

- Follow-up Brand Mark Fix (Phase 2071-B/C): replaced the legacy 2019 `icon-park-outline:lark` paper-plane path in `packages/assistant-ui/src/ui/settings/channel-mark.tsx` (and `assets/channel-marks/README.md`) with the modern Feishu / Lark 3-ribbon origami bird mark (`viewBox="3 3 42 42"`, 3 monochrome `currentColor` tonal layers `0.45 / 1.0 / 0.78`, visually verified via `rsvg-convert` across light/dark circles and `18px` optical sizing alongside the other 5 marks; guarded in `channels-section.test.tsx`). Frozen verification passed: `@wanex/assistant-ui` `build:browser --check` + `check` + 107/107 files / 1,078 tests, `@wanex/desktop` `build` (`fileCount: 20`, `bytes: 14471973`, `hasNodeModules: false`) + `check` + 56/56 files / 362 tests. Renderer-only update.


### Phase 2074 — Channels UI Polish + Zero-Dependency WebGPU/WebGL2 `MagicTreeQr` (Completed)

Completed the Channels visual craft pass and added an original zero-dependency interactive 3D-tree-to-2D QR primitive (`packages/assistant-ui/src/ui/primitives/{qr-svg.ts,tree-qr-scene.ts,tree-qr-webgpu.ts,tree-qr-webgl.ts,magic-tree-qr.tsx,magic-tree-qr.module.css}`, exported via `@wanex/assistant-ui/client`): replaced the 6-platform enumeration in `channelsHint` with concise copy (`i18n/settings.ts`); unified all 6 channel brand icons (`ui/settings/channel-mark.tsx`, `assets/channel-marks/README.md`) as bare 100% solid `currentColor` silhouettes with optically normalized `viewBox` framing (removing outer circles from WeCom/Telegram and replacing Feishu's faded opacity with a `useId()` negative-space seam mask, verified via `rsvg-convert`); enlarged the guide-strip compact QR (`ui/settings/{channels.tsx,channels.module.css}`) to a `104px` clickable rounded-SVG `<QrCode quietZone={2} />` with left-aligned `.guidePortalLink` and a `240px` nested `<EditorDialog>` Zoom Lightbox; and built `<MagicTreeQr>` with runtime browser capability detection (`WebGPU → WebGL2 → Rounded SVG`), non-repeating randomized high-contrast (`>= 4.5:1`) botanical palettes per open, ~1.0s auto-morph from swaying 3D voxel tree into crisp flat top-down 2D QR with smooth white quiet-zone backdrop and 0% idle GPU sleep, click toggle (`点击变回一棵树` ↔ `点击查看平面码`), classic QR switch (`改用普通二维码` ↔ `切换立体树码`), `prefers-reduced-motion` support, and clean GPU disposal. Wired `<MagicTreeQr>` across Channels WeChat QR, Telegram binding QR, Guide Zoom Lightbox, and Desktop `MobileAccessSection` (`apps/desktop/src/renderer/server/mobile-access.tsx`, `styles.css`, `localization/resources.ts`). Real headless Chrome GPU verification confirmed zero errors and pixel-identical WebGPU/WebGL2 rendering (catching WGSL reserved keyword `meta` and adding `pushErrorScope`/`popErrorScope` fallback). Single frozen verification passed: `@wanex/assistant-ui` `build:browser --check` + `check` + 108/108 files / 1,087 tests (`magic-tree-qr.test.tsx` 8/8, `channels-section.test.tsx` 7/7, `lunar-tokens.test.ts` 0 violations), `@wanex/desktop` `build` (`fileCount: 20`, `bytes: 14518641`, `hasNodeModules: false`) + `check` + 56/56 files / 362 tests (`mobile-access.test.ts` 3/3, `packaging-policy.test.mjs` 40/40), `test:public-contract-audit` (9/9). Renderer-only update; reload window to see changes without restarting the Desktop backend. See implementation/2074-magic-tree-qr-and-channels-polish.md.


### Phase 2075 — High-Fidelity Botanical 4-Season `MagicTreeQr` (Completed)

Upgraded Wanex's zero-dependency `MagicTreeQr` (`packages/assistant-ui/src/ui/primitives/{tree-qr-scene.ts,tree-qr-webgpu.ts,tree-qr-webgl.ts,magic-tree-qr.tsx}`, framing in `ui/settings/channels.tsx` and `apps/desktop/src/renderer/server/mobile-access.tsx`) from voxel cubes into a high-craft botanical 3D illustration with pixel-identical WebGPU and WebGL2 parity: expanded to a **4-season × 10-theme** curated registry (`spring-sakura`, `spring-cerulean`, `spring-jade`, `spring-wisteria`, `spring-coral`, `spring-gold`, `spring-snow`, `summer-emerald`, `autumn-maple`, `winter-pine`, all `>= 4.5:1` WCAG flat-2D scannable contrast) selected by a two-stage non-repeating seasonal picker (`40%` spring / `20%` summer / `20%` autumn / `20%` winter); replaced voxel cubes with 7 shared instanced GPU pipelines (`blocks`, `grass`, `branches`, `flowers`, `fallingPetals`, `rain`, `butterflies`) rendering up to 5,200 procedural 108-vertex curved 3D 5-petal blossoms & 3-petal leaves (proportional tip-weight allocation + apex fill + 104 fallen courtyard petals), 440 8-sided curved barked branch segments (4–5 levels), 5,600 dense 8-tier wildflower grass blades, 24 tumbling aerial petals/leaves/snowflakes with radial 3D↔2D transition burst & damped spring camera bob, 14 symmetric V-flapping 4-color summer butterflies, 420 slanted autumn rain streaks + wet cobblestone specular ripples, patchy snow-capped winter evergreen pine with crimson plum accents, and proper linear-to-sRGB ACES + `pow(1/2.2)` gamma + subsurface scattering shading. Iteratively verified on real headless Chrome Metal WebGPU and ANGLE WebGL2 across all 4 seasons + dark/light cards + flat 2D QR (`ERRORS: NONE`). Single frozen verification passed: `@wanex/assistant-ui` `build:browser --check` + `check` + 108/108 files / 1,087 tests (`magic-tree-qr.test.tsx` 8/8, `channels-section.test.tsx` 7/7, `lunar-tokens.test.ts` 0 violations), `@wanex/desktop` `build` (`fileCount: 20`, `bytes: 14567918`, `hasNodeModules: false`) + `check` + 56/56 files / 362 tests (`packaging-policy.test.mjs` 40/40), `test:public-contract-audit` (9/9). Renderer-only update; reload window without restarting the Desktop backend. See implementation/2075-magic-tree-qr-botanical-seasons.md.

- Follow-up Guide-Strip & SVG CSS Audit (Phase 2075): fixed `.miniQrButton svg` and `.qrFrame svg` specificity leaks in `channels.module.css` (which stretched the `11px` zoom badge icon and `.qrFrame` loading/confirmed/refresh icons to `100%`), added `showControls?: boolean` to `MagicTreeQr`, upgraded all 5 guided channel connect dialogs (`channels.tsx`) to directly render inline `<MagicTreeQr size={136} showControls={false} />` paired with an always-visible `放大二维码` button beside the portal link (zero corner occlusion or hidden hover), and removed dead `.mobile-qr-frame` rules in Desktop `styles.css`. Single frozen verification passed: `@wanex/assistant-ui` `build:browser --check` + `check` + 108/108 files / 1,088 tests (`magic-tree-qr.test.tsx` 9/9, `channels-section.test.tsx` 7/7, `lunar-tokens.test.ts` 0 violations), `@wanex/desktop` `build` (`fileCount: 20`, `bytes: 14567043`, `hasNodeModules: false`) + `check` + 56/56 files / 362 tests (`packaging-policy.test.mjs` 40/40), `test:public-contract-audit` (9/9). Renderer-only update.


### Phase 2076 — IM Channels Multimodal Closure (Images / Voice STT / Files + In-Channel Slash Commands) (Completed)

Completed end-to-end multimodal media and remote command control across all 6 IM channels with zero new packages, zero new dependencies, and zero lower-layer changes. Added Host-internal isolated submission flags (`attachmentResourceIds`, `createNewSession`, `preserveSelection`) in `apps/assistant/src/{conversation/{model,operation,submission-identity}.ts,attachments/service.ts,state/assistant.ts}` so background IM turns attach immutable `Resource` records without hijacking Desktop `state.selection`, `newConversationSessionId`, or `conversationAttachmentDrafts`. Added `apps/assistant-host/src/channels/media.ts` (bounded streaming HTTP downloader, magic-byte MIME sniffer, filename sanitizer, `<= 64 KiB` UTF-8 text-file inline fallback, Node `node:crypto` WeChat AES-128-ECB & WeCom AES-256-CBC helpers, and SHA-256-verified chunked `Storage` resource reader), extended `store.ts` with per-peer `assistantId` persisted across `/new`, upgraded all 6 adapters (`telegram`, `feishu`, `wecom`, `dingtalk`, `qq`, `wechat-ilink`) for official inbound & outbound image/voice/file flows (plus Telegram `setMyCommands`), and upgraded `bridge.ts`, `manager.ts`, `index.ts`, and `application/start.ts` with lazy post-authorization media downloads, automatic voice transcription via `LocalAudioTranscriptionPort` (reusing native platform transcripts when available), verified outbound `ConversationResourcePart` delivery, and out-of-band `/stop`, `/status`, `/help`, `/assistant`, and `/new` slash commands. Single frozen verification passed: `@wanex/assistant` `check` + 32/32 files / 238 tests (`channel-submission-isolation.test.ts` 1/1), `@wanex/assistant-host` `check` + 94/94 files / 864 tests (`channels-multimodal.test.ts` 4/4, `channels.test.ts` 8/8), `@wanex/desktop` `build` (`fileCount: 20`, `bytes: 14616519`, `hasNodeModules: false`) + `check` + 56/56 files / 362 tests (`packaging-policy.test.mjs` 40/40), `test:public-contract-audit` (9/9). Desktop main restart required for backend/Host changes. See implementation/2076-im-channels-multimodal-and-commands.md.


### Phase 2076 — IM Channels Multimodal Closure (Images / Voice STT / Files + In-Channel Slash Commands) (Completed)

Completed full end-to-end multimodal media and remote-control commands across all 6 IM channels with zero new packages, zero new external dependencies, and zero lower-layer changes: added Host-internal `attachmentResourceIds`, `createNewSession`, and `preserveSelection` flags on `SubmitConversationOperationRequest` (`apps/assistant/src/{conversation/{model,operation,submission-identity}.ts,attachments/service.ts,state/assistant.ts}`) so background IM turns ingest immutable `Resource`s cleanly without mutating Desktop `state.selection`, `newConversationSessionId`, or `conversationAttachmentDrafts`; created `apps/assistant-host/src/channels/media.ts` (bounded streaming HTTP downloader, magic-byte/extension MIME sniffing, filename sanitization, Node `node:crypto` WeChat AES-128-ECB & WeCom AES-256-CBC helpers, SHA-256-verified chunked `Storage` reads, and `<= 64 KiB` UTF-8 text-file fallback on text-only models) and extended `channels/store.ts` with per-peer persisted `assistantId`; upgraded all 6 adapters (`telegram`, `feishu`, `wecom`, `dingtalk`, `qq`, `wechat-ilink`) for captionless inbound photos/voice/files/rich-text and outbound images/files (plus Telegram `setMyCommands` slash menu sync), strictly gating all downloads behind `isPeerAuthorized`; wired `LocalAudioTranscriptionPort` STT + out-of-band immediate `/stop`, `/status`, `/help`, `/assistant` (preserved across `/new`) into `channels/{bridge,manager,index}.ts` and `application/start.ts`. Single frozen verification passed: `@wanex/assistant` `check` + 32/32 files / 238 tests (`channel-submission-isolation.test.ts` 1/1), `@wanex/assistant-host` `check` + 94/94 files / 864 tests (`channels.test.ts` 8/8, `channels-multimodal.test.ts` 4/4), `@wanex/desktop` `build` (`fileCount: 20`, `bytes: 14616519`, `hasNodeModules: false`) + `check` + 56/56 files / 362 tests (`packaging-policy.test.mjs` 40/40), `test:public-contract-audit` (9/9). Desktop main restart required for backend/Host changes. See implementation/2076-im-channels-multimodal-and-commands.md.


### Phase 2077 — Advanced Cross-Session Full-Text Search (Multi-Term FTS5, Structured Filters, Inline Highlights & Archived Search) (Completed)

Upgraded the cross-session SQLite FTS5 search stack bottom-up across `@wanex/protocol`, `schemas/storage-rpc`, `crates/system-service`, `@wanex/storage`, `@wanex/assistant`, `@wanex/assistant-ui`, and `@wanex/desktop` with zero new packages and zero new dependencies: extended `SearchSessionsRequest` / `SearchSessionsWire` / `SessionSearchHit` with optional structured filters (`archivedOnly`, `role`, `sinceMs`, `untilMs`, `assistantId`, `sourceKind`, `channelId`) and hit metadata (`assistantId`, `sourceKind`, `channelId`, `matchCount`) while bringing `search-sessions`, `read-usage-summary`, and `fork-session` into exact parity in `docs/architecture/storage-rpc-ownership.json` and `scripts/storage-rpc-schema.test.mjs`; upgraded `crates/system-service/src/session_search` to additive disposable format v2 (`session_search_meta` derived from authoritative `session_input`, transparent v1 -> v2 upgrade on open without touching `CURRENT_SCHEMA_VERSION`, multi-term & quoted-phrase hybrid FTS5 trigram + short-token matching, multi-word title search, filter-only browsing, `match_count`, and multi-term snippet centering); wired fail-closed filter validation across `apps/assistant/src/surface/input/navigation.ts`, `packages/assistant-ui/src/application/request.ts`, and `apps/desktop/src/assistant/ipc.ts` plus multi-host search fan-out in `apps/desktop/src/renderer/product.tsx`; added collapsible Lunar `SearchFilterBar`, `<mark>` keyword highlighting, and speaker/time/channel/assistant/match-count badges in `CommandPalette` (gating filter UI on `canSearchMessages` to preserve default Lunar prototype computed styles); wired multi-term inline CSS Custom Highlight API highlighting (`::highlight(wanex-find-active)`) on `ConversationTimeline` search jumps and `ArchivedConversationPreviewDialog` (`highlightSequence` auto-scroll + `highlightQuery`), and upgraded Settings → Archived Conversations (`archived.tsx`) to debounced FTS5 archived search. Single frozen verification passed: `cargo fmt -- --check`, `cargo clippy --all-targets -- -D warnings`, `cargo test -p wanex-system-service` (258/258), `audit:storage-rpc-generation`, `audit:storage-rpc-ownership` (0 failures), `test:storage-rpc-ownership-audit` (2/2), `test:storage-rpc-schema` (18/18), `api:sdk` (31 reports), `test:public-contract-audit` (9/9), all 7 affected package `check` gates + `@wanex/desktop build` (`fileCount: 20`, `hasNodeModules: false`), `@wanex/storage` (12/12 files, 120/120 tests incl. `session-search.test.ts`), `@wanex/app` (36/36, 248/248), `@wanex/assistant` (32/32, 238/238), `@wanex/assistant-ui` (`--maxWorkers=4`, 108/108 files, 1,090/1,090 tests incl. `lunar-tokens.test.ts` and `p0-craft.test.tsx` 39/39), and `@wanex/desktop` (56/56 files, 363/363 tests incl. `assistant-ipc.test.ts` 4/4 and `packaging-policy.test.mjs` 40/40). Desktop main & native `wanex-system-service` restart required to load updated backend/native binary. See implementation/2077-cross-session-search-filters-and-highlights.md.


### Phase 2078 — Active-Layer Shortcut & Summon Focus Fix for Keep-Mounted Popups (Completed)

Fixed the bug where `⌘K` (and other document-level shortcuts) failed outside the right conversation sheet whenever focus rested on `document.body` (e.g., initial launch or clicking left-sidebar blank space/headings/chrome): `ComposerModelPicker`, `ComposerAssistantPicker`, and `ModelSelect` keep their closed Base UI portals mounted (`keepMounted hidden={!open}`), leaving a closed `<div role="dialog" data-closed="">` popup in the DOM that falsely matched `[role="dialog"]:not([inert])` in `useNavigationShortcuts`, `ApprovalPanel`, and Desktop summon `focusComposer()`. Added internal `hasActiveBlockingLayer()` (`packages/assistant-ui/src/ui/shared/active-layer.ts`) ignoring `[hidden]`/`[inert]`/`[data-closed]` self/ancestors, applied it across `shortcuts.ts` (including host wrappers, `document`, and mobile drawer navigation shortcuts) and `approval.tsx`, mirrored the ancestor filter in `apps/desktop/src/renderer/product.tsx`, and added defense-in-depth `inert` alongside `hidden` on the three keep-mounted portals (`model-picker.tsx`, `assistant-picker.tsx`, `model-select.tsx`). Single frozen verification passed: real headless Chromium Playwright verification at 980px & 1440px (all initial/sidebar/timeline/composer/open-picker/settings assertions), `@wanex/assistant-ui` `build:browser` + `check` + `--maxWorkers=2` (108/108 files, 1,091/1,091 tests), `@wanex/desktop` `build` (`fileCount: 20`, `bytes: 14641630`, `hasNodeModules: false`) + `check` + 56/56 files / 363/363 tests, and `test:public-contract-audit` (9/9). Desktop restart/reload required to load the rebuilt renderer bundle. See implementation/2078-active-layer-shortcut-focus-fix.md.


### Phase 2079 — Dialog Return-Focus Hygiene (Completed)

Fixed stray focus rings on the top-left sidebar collapse button (`toggle-sidebar`) and pointer-clicked passive conversation timelines when dismissing dialogs with `Escape`: added shared `captureReturnFocus()` and `resolveReturnFocus()` in `packages/assistant-ui/src/ui/shared/active-layer.ts` and wired them across `shell/app.tsx`, `commands/palette.tsx`, `primitives/editor-dialog.tsx`, `primitives/confirm-dialog.tsx`, `settings/subdialog.tsx`, `workbench/panel.tsx`, and `shared/focus-boundary.ts` so `document.body`/`document.documentElement` never fall through to Base UI's `getFirstTabbableElement(body)`, pointer-clicked passive reading viewports (`[data-ui-conversation-timeline]`/`[data-ui-team-timeline]` with `:focus-visible` false) do not flash a full-pane focus outline on `Escape`, while keyboard-`Tab`-focused timelines, composers, explicit trigger buttons, and `SettingsSubdialog` busy-transition return targets remain preserved. Single frozen verification passed: real headless Chromium Playwright verification at 980px & 1440px (7 focus-return flows × 2 viewports), `@wanex/assistant-ui` `build:browser` + `check` + `--maxWorkers=1` (108/108 files, 1,092/1,092 tests), `@wanex/desktop` `build` + `check` + 56/56 files / 363/363 tests, and `test:public-contract-audit` (9/9). Desktop restart/reload required to load the rebuilt renderer bundle. See implementation/2079-dialog-return-focus-hygiene.md.


### Phase 2080 — Replace All Platform-Native Controls with Lunar Primitives & Add Static Guard (Completed)

Audited every HTML form/popup control across `packages/assistant-ui/src` and `apps/desktop/src/renderer` and replaced all OS-rendered widgets with cross-platform Lunar primitives: extended `Select` (`packages/assistant-ui/src/ui/primitives/select.tsx`, `select.module.css`, exported from `@wanex/assistant-ui/client`) with `variant="pill"`, `active`, `align`, `side`, `triggerProps`, and `z-index: 120`; replaced all 5 native `<select>` elements in `commands/search-filters.tsx` (with `.command-palette { overflow: visible; }` so portaled popups are never clipped when the palette is short), replaced `<input type="datetime-local">` in `conversation-actions/goal-form.tsx` with a Lunar calendar + 24-hour `Select` popover (`GoalDeadlineField`), replaced `<select>` in `apps/desktop/src/renderer/server/mobile-access.tsx` with Lunar `<Select variant="pill">`, replaced `<select>` in `apps/desktop/src/renderer/quick-ask/quick-ask-view.tsx` with a Lunar Spotlight inline model picker panel inside `contentRef` (auto-resizing Quick Ask's BrowserWindow with zero clipping and layered `Escape` dismissal), stripped native `<input type="number">` spin arrows and `<input type="search">` clear buttons in `packages/assistant-ui/src/assets/global.css`, styled Quick Ask / Card Popout scrollbars in `apps/desktop/src/renderer/styles.css`, and added a permanent static guard in `packages/assistant-ui/test/lunar-tokens.test.ts` forbidding `<select>` and OS date/time/color inputs across both UI and Desktop renderer source trees. Single frozen verification passed: `@wanex/assistant-ui` `build:browser` + `check` + `--maxWorkers=1` (108/108 files, 1,093/1,093 tests), `@wanex/desktop` `build` (`fileCount: 20`, `bytes: 14653078`, `hasNodeModules: false`) + `check` + 56/56 files / 363/363 tests, `test:public-contract-audit` (9/9), and live headless Chromium Playwright verification + visual screenshot confirmation of unclipped Lunar `Select` inside `CommandPalette`. Desktop restart/reload required to load the rebuilt renderer bundle. See implementation/2080-replace-native-controls-with-lunar-primitives.md.


### Phase 2081 — Per-Conversation Scroll Position Memory Across Session & Group Switches (Completed)

Fixed conversation scroll positions resetting to the bottom when switching between sessions, groups, or Settings: added bounded App-scoped `createConversationScrollMemory()` and `ConversationScrollMemoryProvider` in `packages/assistant-ui/src/ui/conversation/scroll.ts`, wired the provider in `packages/assistant-ui/src/ui/shell/app.tsx`, namespaced `session:<id>` and `team:<id>` keys with `persistPosition` in `conversation/timeline.tsx` and `team/timeline.tsx`, and extended `useConversationScrollOwnership` to continuously record `{ followLatest, scrollTop, anchor }` (capturing the top visible `[data-ui-timeline-item]` offset) and restore detached reading positions on return — including a bounded `pendingRestore` window for asynchronous `VirtualTimeline`/content height hydration that yields immediately to any user scroll input, `jumpToLatest`, or search jump. Single frozen verification passed: `@wanex/assistant-ui` `build:browser` + `check` + `--maxWorkers=1` (108/108 files, 1,098/1,098 tests incl. `conversation-scroll.test.tsx` 30/30), `@wanex/desktop` `build` (`fileCount: 20`, `bytes: 14656033`, `hasNodeModules: false`) + `check` + 56/56 files / 363/363 tests, `test:public-contract-audit` (9/9), and live headless Chromium Playwright verification (`6125 → 6125` exact restoration across both 1:1 session switches and Group `TeamTimeline` unmount/remount switches, plus bottom pinning after `jumpToLatest`). Desktop restart/reload required to load the rebuilt renderer bundle. See implementation/2081-conversation-scroll-position-memory.md.


### Phase 2082 — Zero-Shift Interactive Card Caching, Live Theme Hot-Swap & React 19.2 `<Activity>` Warm Keep-Alive (Completed)

Eliminated card reload flicker, `48px → 360px → actual` height jumps, theme-switch iframe rebuilds, and lost interactive state across HTML Artifact, MCP App, and A2UI cards while keeping strict opaque zero-network sandbox isolation: added `WeakMap<Client, CardClientCache>` (`packages/assistant-ui/src/ui/cards/card-cache.ts`) caching SHA-256-verified payloads (24 entries / 8 MB LRU), measured card heights (128 LRU), and A2UI `dataModel` / `wanexCard.setState` state (64 entries / 32 KB max) for synchronous frame-1 hydration in `html-artifact-card.tsx`, `mcp-app-card.tsx`, and `a2ui-card.tsx`; upgraded `apps/assistant/src/ui-cards/html-artifact.ts` & `mcp-app.ts` bridges with live `wanex.sandbox.theme` CSS hot-swapping (removing theme tokens from `<iframe key>`), `wanex.sandbox.visibility` `requestAnimationFrame` pause/resume, and script-safe `initialState` hydration; changed `/assets/card-sandbox.html` in `apps/assistant-host/src/web-host/response.ts` to `cache-control: private, max-age=3600` (retaining strict CSP); wired a bounded 3-session React 19.2 `<Activity>` warm pool in stable DOM insertion order inside `packages/assistant-ui/src/ui/shell/app.tsx` exclusively for sessions containing HTML Artifact / MCP App cards, paired with `<Activity>` re-activation scroll restoration in `conversation/scroll.ts` and `sandboxWindowRef` pause signaling during ref-detached cleanup. Single frozen verification passed: `@wanex/assistant` `check` + 32/32 files / 238/238 tests, `@wanex/assistant-host` `check` + card integration tests (2/2 files, 5/5 tests), `@wanex/assistant-ui` `build:browser` + `check` + `--maxWorkers=1` (108/108 files, 1,101/1,101 tests), `@wanex/desktop` `build` (`fileCount: 20`, `bytes: 14670651`, `hasNodeModules: false`) + `check` + 56/56 files / 363/363 tests, `test:public-contract-audit` (9/9), `api:sdk` (31 reports), and live headless Chromium Playwright verification proving live iframe & slider preservation across session/group switches, `rAF` pause/resume (`35 → 35 → 47`), live dark-mode hot-swap without reload, and 0px-shift cold-eviction recovery (`620px`, 0 loading flash, 1 delivery, 1 sandbox fetch). Desktop main & renderer restart required to load updated host header and renderer bundle. See implementation/2082-sandbox-card-cache-theme-hotswap-and-activity-keepalive.md.


### Phase 2083 — Zero-Shift Image/Mermaid Caching & Desktop Scheduled Notifications / Unread Badge (Completed)

Eliminated single-image and Mermaid diagram remount layout shifts and added Desktop Dock/taskbar unread badge synchronization plus dedicated localized scheduled-task notifications: added a bounded per-`Client` `WeakMap` image dimension LRU cache (256 entries) in `packages/assistant-ui/src/ui/resources/use-image-preview.ts` reserving exact single-image `aspect-ratio` in `image-gallery.tsx` while keeping exact `prepareResourceDelivery`/`releaseResourceDelivery` lease semantics; added a 48-entry / 4 MB theme-keyed Mermaid SVG + height LRU cache in `packages/assistant-ui/src/ui/conversation/markdown-diagram.tsx` that skips the 250ms debounce and sandbox iframe spawn on remount; updated `/assets/diagram.html` and `/assets/diagram.js` headers in `apps/assistant-host/src/web-host/response.ts` to `cache-control: private, max-age=3600` (retaining strict CSP & CORP); extended `apps/desktop/src/notifications/{bridge,ipc}.ts`, `main.ts`, `preload.ts`, and `renderer/assistant/{attention,directory}.ts` with validated `NOTIFICATION_IPC.badge` (`0..999`, macOS `app.dock.setBadge` + `app.setBadgeCount`, reset on dispose) and structured privacy-preserving scheduled-task copy detected canonically from `snapshot.view.settings.schedules.schedules` (continuing to reject free-form message bodies). Single frozen verification passed: `@wanex/assistant-host` `check` + 2/2 files / 30/30 tests, `@wanex/assistant-ui` `build:browser` + `check` + `--maxWorkers=1` (108/108 files, 1,103/1,103 tests), `@wanex/desktop` `build` (`fileCount: 20`, `bytes: 14674470`, `hasNodeModules: false`) + `check` + 56/56 files / 364/364 tests, and `test:public-contract-audit` (9/9). Desktop main & renderer restart required. See implementation/2083-media-diagram-cache-and-desktop-notifications.md.


### Phase 2084 — Assistant Voice Synthesis (TTS) & Desktop/Mobile Hands-Free Voice Loop (Completed)

Added decoupled BYOK voice synthesis (TTS) with zero-config system/browser speech fallback and a hands-free microphone-to-speech loop across Desktop and Mobile LAN PWA: created `apps/assistant-host/src/provider/audio-speech.ts` (`VOICE_SPEECH_CONFIG_KEY`) supporting `browser` (default), `auto` (OpenAI / OpenAI-compatible reuse), and `custom` (SiliconFlow `CosyVoice2-0.5B`, OpenAI `gpt-4o-mini-tts`, local loopback, custom URL) with `SecretStorePort`-exclusive credentials, 4,096-char text bound, 10 MB streaming audio cap, and MIME validation; wired `/wanex/assistant/audio-speech` into `web-host/{types,browser-client,index,router,mobile-access}.ts` and `application/start.ts` with `hostSessionToken` auth and `403 mobile_admin_forbidden` on Mobile `PUT`; implemented `markdownToSpeechText`/`chunkSpeechText` (`conversation/speech.ts`), single-speaker `SpeechPlaybackProvider` (`conversation/speech-playback.tsx`), inline Speak/Pause/Stop/Speed controls in `message-actions.tsx`, Lunar Settings → Models → Voice output dialog (`voice-output-card.tsx`) with speed, auto-speak toggle, and live voice preview, and session-fenced auto-read after voice input in `shell/app.tsx`. Single frozen verification passed: `@wanex/assistant-host` `check` + 3/3 files / 36/36 tests, `@wanex/assistant-ui` `build:browser` + `check` + `--maxWorkers=1` (109/109 files, 1,108/1,108 tests), `@wanex/desktop` `build` (`fileCount: 20`, `bytes: 14714635`, `hasNodeModules: false`) + `check` + 56/56 files / 364/364 tests, and `test:public-contract-audit` (9/9). Desktop main & renderer restart required. See implementation/2084-voice-synthesis-tts-and-hands-free-loop.md.

### Phase 2085: SubAgent Real-Time Observability & Independent Control (Complete)

Upgraded delegated SubAgent visibility and independent operator control across `@wanex/assistant`, `@wanex/assistant-host`, and `@wanex/assistant-ui`: extended `ConversationTask` and `ConversationTaskDetail` (`apps/assistant/src/conversation/tasks.ts`, `surface/validation/results.ts`) with isolation `access`, `stepCount`, and durable `usage` (`inputTokens`, `outputTokens`, `totalTokens`); projected aggregated provider invocation telemetry via `aggregateTaskStats` in `apps/assistant-host/src/agent-tasks/presentation.ts`; added 1-second active elapsed ticking (`useActiveClock`), isolation badges (`data-ui-child-task-access`), step/token summaries, batch **Stop all** (`data-ui-child-tasks-cancel-all`), per-task inline cancel error alerts (`data-ui-child-task-cancel-error`), 2.5-second live detail auto-polling (`LIVE_DETAIL_POLL_MS`), detailed token breakdown, and one-click result copy in `packages/assistant-ui/src/ui/conversation/{child-tasks.tsx,child-tasks.module.css}` and `i18n/conversation.ts`. Single frozen verification passed: `@wanex/assistant` `check` + 32/32 files / 238/238 tests, `@wanex/assistant-host` `check` + focused suite (2/2 files, 5/5 tests), `@wanex/assistant-ui` `build:browser` + `check` + `--maxWorkers=1` (109/109 files, 1,109/1,109 tests), `@wanex/desktop` `build` (`fileCount: 20`, `bytes: 14720081`, `hasNodeModules: false`) + `check` + 56/56 files / 364/364 tests, `test:public-contract-audit` (9/9), and `api:sdk` (31 reports). Desktop main & renderer restart required. See implementation/2085-subagent-observability-and-control.md.

### Phase 2086: Programming Workbench Closure (Complete)

Closed the Desktop programming Workbench inner loop across `@wanex/assistant-ui` (`client/contracts.ts`, `ui/workbench/panel.tsx`, `ui/shell/app.tsx`, `i18n/workbench.ts`) and `@wanex/desktop` (`workbench/{bridge,owner,ipc,explorer}.ts`, `main.ts`, `renderer/workbench/{view,terminal,terminal-frame,files,styles.css}`): `Terminal` and `Files & Git` auto-open directly on the active single conversation's host-authorized bound workspace folder (re-verified in Electron main via `realpath` against `assistant.shell.workspaceFolders.listWorkspaceFolders`, silently skipped under `autoOnly` when unauthorized, never inheriting group folders); `Terminal` adds one-click **Send recent output** (`terminal.read-tail`, last 80 lines / 24 KB) and **Change folder**; `Browser` uses a single isolated persistent partition (`persist:wanex-workbench-browser`) with explicit **Clear browsing data** (`browser-clear-data`) and emits `browser-open-tab` for allowed `target="_blank"` navigations up to the 12-tab cap; `Files & Git` splits **Staged** vs. **Changes** with per-file and batch Stage/Unstage (`files-git-stage`, `files-git-unstage`, supporting unborn HEAD) plus a guarded local Commit box (`files-git-commit`, non-empty message, staged check, never `--no-verify`/`--amend`/`push`). Single frozen verification passed: `@wanex/assistant-ui` `build:browser` + `check` + `--maxWorkers=1` (109/109 files, 1,109/1,109 tests, including `lunar-tokens.test.ts`), `@wanex/desktop` `build` (`fileCount: 20`, `bytes: 14734462`, `hasNodeModules: false`) + `check` + 56/56 files / 368/368 tests, and `test:public-contract-audit` (9/9). Desktop main & renderer restart required. See implementation/2086-workbench-terminal-browser-git-closure.md.

### Phase 2087: Eliminate App-Layer Polling Loops in Favor of Event-Driven SSE / Push (Complete)

Replaced three redundant polling loops with pure event-driven subscriptions: removed the 2.5s `setInterval` poll in `ChildTaskDetailDialog` (`packages/assistant-ui/src/ui/conversation/child-tasks.tsx`) and subscribed to the shared `client.subscribe` SSE stream with in-flight coalescing; removed the 1s `setTimeout` poll in `useContextCompaction` (`packages/assistant-ui/src/ui/conversation/context-compaction-control.tsx`) while ensuring `cancel()` also notifies SSE listeners in `apps/assistant-host/src/context-compaction.ts`; removed the 400ms SQLite `pollTimer` and dead `pollIntervalMs`/`turnPollIntervalMs` options in `ChannelTurnBridge` (`apps/assistant-host/src/channels/{bridge,manager}.ts`), isolating optional 4.5s `onTyping` platform keepalives from SQLite reads. Single frozen verification passed: `@wanex/assistant-host` `check` + 4/4 files / 23/23 tests, `@wanex/assistant-ui` `build:browser` + `check` + `--maxWorkers=1` (109/109 files, 1,109/1,109 tests), `@wanex/desktop` `build` (`fileCount: 20`, `bytes: 14734698`, `hasNodeModules: false`) + `check` + 56/56 files / 368/368 tests, and `test:public-contract-audit` (9/9). Desktop main & renderer restart required. See implementation/2087-eliminate-app-polling-loops.md.

### Phase 2088: Replace Remaining Safe Polling Loops with Event-Driven Waits (Complete)

Eliminated all remaining safe-to-remove polling loops across `@wanex/app`, `@wanex/assistant-host`, and `@wanex/assistant-ui` while preserving external-protocol/OS-constrained checks: upgraded `WanexAppConversationOperationController.waitForTerminal` (`packages/app/src/{conversation-operation,app}.ts`) to subscribe directly to `WanexAppConversationEventHub` and stop/dispose wakeups instead of 50ms sleep polling; replaced 1s MCP OAuth `authStatus` polling with single abortable `waitAuth` (`apps/assistant-host/src/mcp/{oauth,settings/model,settings/commands}.ts`, `web-host/routes/mcp.ts`, `packages/assistant-ui/src/{client/contracts,client/http-client,ui/settings/mcp}.ts(x)`); replaced 2s channel owner-pairing `listChannels()` polling with single abortable `waitOwnerPairing` (`apps/assistant-host/src/channels/{model,manager}.ts`, `web-host/routes/channels.ts`, `packages/assistant-ui/src/{client/contracts,client/http-client,ui/settings/channels}.ts(x)`), with disconnect-safe `response.once("close")` abort cleanup. Single frozen verification passed: `@wanex/app` `check` + 36/36 files / 248/248 tests, `@wanex/assistant-host` `check` + 5/5 files / 39/39 tests, `@wanex/assistant-ui` `build:browser` + `check` + `--maxWorkers=1` (109/109 files, 1,110/1,110 tests), `@wanex/desktop` `build` (`fileCount: 20`, `bytes: 14738100`, `hasNodeModules: false`) + `check` + 56/56 files / 368/368 tests, `test:public-contract-audit` (9/9), and `api:sdk` (31 reports). Desktop main & renderer restart required. See implementation/2088-event-driven-waits-for-oauth-pairing-and-app.md.

### Phase 2089: Lunar Refined Scrollbars & Zero-Clip Interactive Cards (Complete)

Replaced heavy, always-visible, rounded-border-clipping scrollbars across Wanex (main UI, dialogs/menus, Quick Ask, Card Popout, Workbench terminal, and sandboxed HTML Artifact / MCP App cards) and eliminated premature internal scrollbars on standard interactive cards: softened Lunar scrollbar opacity tokens (`packages/assistant-ui/src/assets/tokens.css`), slimmed `packages/assistant-ui/src/assets/scrollbars.css` from a `12px` / `6px` permanent bar to an `8px` rail / `4px` rounded capsule that is `transparent` at rest and reveals on `:hover` or active scroll (`[data-scrolling="true"]`) with `margin: 4px` (`margin-block: 10px` on dialogs/menus/listboxes/card bodies) while preserving `@media (forced-colors: active)`; added per-`Document` ref-counted zero-polling `installScrollReveal()` (`packages/assistant-ui/src/ui/shared/scroll-reveal.ts`, exported from `@wanex/assistant-ui/client`, wired in `ui/shell/app.tsx` and `apps/desktop/src/renderer/entry.tsx`); aligned Desktop `.quick-ask-shell`, `.card-popout-shell`, and `.xterm-viewport` scrollbars (`apps/desktop/src/renderer/{styles.css,workbench/terminal-frame.css}`); raised inline `MAX_HEIGHT` from `720px` to `960px` in `html-artifact-card.tsx` and `mcp-app-card.tsx`; and refined injected sandbox scrollbar CSS (initial and live `wanex.sandbox.theme` hot-swap) with `8px` / `4px` capsules, `margin: 12px 0` corner clearance, rest-transparent hover/scroll reveal, and cleaner `document.body` height measurement in `apps/assistant/src/ui-cards/{html-artifact.ts,mcp-app.ts}`. Single frozen verification passed: `@wanex/assistant` `check` + 32/32 files / 238/238 tests, `@wanex/assistant-ui` `build:browser` + `check` + `--maxWorkers=1` (110/110 files, 1,112/1,112 tests incl. `lunar-tokens.test.ts` 0 violations and `scroll-reveal.test.ts` 2/2), `@wanex/desktop` `build` (`fileCount: 20`, `bytes: 14743822`, `hasNodeModules: false`) + `check` + 56/56 files / 368/368 tests, and `test:public-contract-audit` (9/9). Desktop main & renderer restart required for updated sandbox HTML injection and rebuilt renderer bundle. See implementation/2089-lunar-refined-scrollbars-and-card-height.md.

- Follow-up fix for Phase 2089: eliminated phantom 100%-height non-scrollable scrollbars on auto-sized inline HTML/MCP cards (reproduced in real Chromium `deviceScaleFactor: 2` as Blink scrollbar-width hysteresis lock on 2-column `aspect-ratio` layouts) by starting inline HTML artifacts in explicit root fit mode (`html[data-wanex-fit="true"] { overflow-y: hidden }`, `body { display: flow-root }`, `Math.ceil(getBoundingClientRect().height)` + `DOMContentLoaded`/`load`/`ResizeObserver` measurement) and synchronizing `{ type: "wanex.sandbox.scroll", scrollable: detached || rawHeight > MAX_HEIGHT }` between `html-artifact-card.tsx`/`mcp-app-card.tsx` and `apps/assistant/src/ui-cards/{html-artifact,mcp-app}.ts`; fixed Blink `:hover` scrollbar style-invalidation skipping across `scrollbars.css`, Desktop `styles.css`, `terminal-frame.css`, `html-artifact.ts`, and `mcp-app.ts` by toggling `--lunar-scroll-thumb`/`--terminal-scroll-thumb`/`--wanex-sb-thumb` on `:is(:hover, [data-scrolling="true"])`. Single frozen verification passed: real headless Chromium pixel proof (`f_aspect` `0px`/`gutter: 0`, `f_tall` `gutter: 8` reveal on hover, `p_fit` `0px`), `@wanex/assistant` 32/32 files / 238/238 tests, `@wanex/assistant-ui` 110/110 files / 1,112/1,112 tests (0 Lunar token violations), `@wanex/desktop` `build` (`fileCount: 20`, `bytes: 14746188`, `hasNodeModules: false`) + 56/56 files / 368/368 tests, and `test:public-contract-audit` 9/9. Desktop main & renderer restart required.

- Follow-up fix 2 for Phase 2089: fixed HTML Artifact & MCP App cards rendering dark on initial boot when Wanex is in Light mode on a Dark-mode OS (`prefers-color-scheme: dark`): removed pre-commit `initialDocTokensRef` in `packages/assistant-ui/src/ui/cards/{html-artifact-card,mcp-app-card}.tsx` so sandbox HTML is built at post-commit delivery time (`sendDocument()`) reading live `readLunarSandboxTheme()` with `sentThemeKeyRef` delta hot-swapping, and hardened `sandbox-theme.ts` (`findAppearanceHost()` + shell-attach `MutationObserver` + `sandboxThemeKey()`). Added dark-OS/light-shell cold-boot regression test in `html-artifact-card.test.tsx`. Single frozen verification passed: `@wanex/assistant-ui` `build:browser` + `check` + 110/110 files / 1,113/1,113 tests (0 Lunar token violations), `@wanex/desktop` `build` (`fileCount: 20`, `bytes: 14746599`, `hasNodeModules: false`) + `check` + 56/56 files / 368/368 tests, and `test:public-contract-audit` 9/9. Renderer-only update; reload/restart Desktop to apply.

### Phase 2090: P0 Baseline Closure — Execution Boundaries, Security Audits, & Reliability Fixes (Complete)

Restored a 100% green repository-wide verification baseline across architecture audits, Rust/JS security checks, pnpm 11 tooling, workspace hygiene, and confirmed UI/test reliability issues: fixed pnpm 11 native `@pnpm/exe/pnpm` binary execution in `scripts/process-step.mjs` (+ unit tests in `scripts/process-step.test.mjs`); resolved all 4 execution-boundary violations by injecting `defaultTranscriptionModelId` from bootstrap roots (`apps/assistant-host/src/{model,application/start,cli/main}.ts`, `apps/desktop/src/main.ts`), removing `= process.env` defaults in `apps/desktop/src/workbench/explorer.ts`, and registering reviewed `shell: false` Desktop OS utilities (`quick-ask/capture.ts`, `workbench/explorer.ts`) in `scripts/audit/execution-boundary-policy.mjs`; resolved all Rust (`rusqlite 0.43.0` / `libsqlite3-sys 0.40.0` fixing `RUSTSEC-2026-0459`, `rustix 1.1.6` fixing `RUSTSEC-2026-0486`) and JS (`@modelcontextprotocol/sdk ^1.32.2`, `@electron/asar ^4.3.4`, version-scoped dev override `"@microsoft/api-extractor@7.59.4>minimatch": "^11.0.1"` documented in `docs/dependency-maintenance.md`) advisories; fixed `ModelsSection` staying stuck on `[data-ui-provider-loading]` after load failure (`packages/assistant-ui/src/ui/settings/models.tsx`) and enabled keyless Test Connection / Connect for manually typed loopback `openai-compatible` URLs (`model-dialogs.tsx`, +2 regression tests in `model-settings-management.test.tsx`); updated 3 stale `commandCount: 108 → 115` assertions in `apps/tui/test/tui.test.ts`; fixed the parallel worker flake in `packages/assistant-ui/test/select.test.tsx` (Base UI `SelectTrigger.onFocus` `forceMount` leaving a `hidden`/`inert` `SelectPositioner` in DOM) by asserting `aria-expanded="false"` and absence of any visible non-`[hidden]` `[role="listbox"]` (25/25 stress passes under `--maxWorkers=8`); and removed stale empty workspace directories. Single frozen verification passed (`pnpm verify --suite source && pnpm --filter @wanex/desktop build && pnpm security:js && pnpm security:rust && pnpm api:sdk`): 1,872 production sources / 0 execution-boundary violations, 0 hygiene/contract/distribution failures, `vp check` 2,731 files / 0 warnings, all 33 TS checks, `@wanex/runtime` 780/780 (+1 skipped), `@wanex/assistant-host` 869/869, `@wanex/app` 248/248, `@wanex/assistant` 238/238, `@wanex/tui` 144/144, `@wanex/assistant-ui` 110/110 files / 1,115/1,115 tests, `@wanex/desktop` 56/56 files / 368/368 tests, Rust `fmt` + `clippy` (0 warnings) + 258/258 tests, Desktop build (`fileCount: 20`, `bytes: 14746771`, `hasNodeModules: false`), `security:js` 0 prod / 0 complete vulnerabilities, `security:rust` 101 crates / 0 vulnerabilities / 0 warnings, and `api:sdk` 31 reports / 0 diff. Desktop main & native restart required to pick up rebuilt `wanex-system-service`, Host, and renderer bundles. See implementation/2090-p0-baseline-boundaries-security-and-fixes.md.

### Phase 2091: Local Model Auto-Discovery & Guided First-Run Connect (Complete)

Added Host-owned bounded loopback auto-discovery for local OpenAI-compatible servers (Ollama `127.0.0.1:11434`, LM Studio `127.0.0.1:1234`, vLLM `127.0.0.1:8000`) and one-click local onboarding: created `apps/assistant-host/src/provider/local-discovery.ts` (`800ms` timeout, `redirect: "error"`, `64 KiB` cap, fixed loopback targets only), exposed `discoverLocalServers` on `LocalProviderCommands` and `GET ${providerManagementPath}/local` behind `requireHostSession` (`apps/assistant-host/src/{model.ts,provider/management.ts,web-host/routes/provider-models.ts,web-host/router.ts}`, automatically absent on Mobile LAN), added strictly validated `Client.discoverLocalProviders` (`packages/assistant-ui/src/client/{contracts.ts,model-discovery.ts,http-client.ts}`), surfaced one-click Connect for detected local servers on `ProviderOnboardingCard` (`ui/conversation/onboarding.*`, `ui/shell/app.tsx`), and added live availability badges + explicit Detect rescan to `ModelSettingsDialog` (`ui/settings/{models.tsx,model-dialogs.tsx,model-settings.module.css}`). Focused verification passed (`@wanex/assistant-host` check + 31/31; `@wanex/assistant-ui` `build:browser` + check + 15/15 incl. `lunar-tokens.test.ts` 0 violations; `@wanex/desktop` check; `audit:execution-boundaries` 0 violations; `test:public-contract-audit` 9/9). See implementation/2091-local-model-auto-discovery-and-onboarding.md.

### Phase 2092: Memory Batch Operations, Portable Export/Import & Skill Export (Complete)

Closed everyday Memory and Skill portability gaps strictly within `@wanex/assistant-ui` without bypassing SQLite CAS boundaries: created `packages/assistant-ui/src/ui/settings/memory-portability.ts` (`wanex.memory-export` v1 JSON export/import with `≤ 512 KiB` / `≤ 200` record / `≤ 2,000` char validation & deduplication, plus `<name>.SKILL.md` local download); added CAS-fenced **Remember all** (filtering out replacement candidates so side-by-side revision comparison stays mandatory) and **Ignore all** batch review actions, plus personal-scope **Export**, confirmed preview **Import** (available even on empty state), and confirmed **Forget all** in `packages/assistant-ui/src/ui/settings/{memory.tsx,memory.module.css}`; and added quiet **Export** (`data-ui-skill-export`) to `SkillDialog` (`skill-dialog.tsx`) with EN/ZH-CN copy (`i18n/{memories,settings}.ts`). Focused verification passed (`@wanex/assistant-ui` `build:browser` + `check` + 35/35 tests incl. `memory-portability-and-skill-export.test.tsx` 6/6, `memory.test.tsx` 9/9, `assistants.test.tsx` 18/18, `lunar-tokens.test.ts` 0 violations; `@wanex/desktop` `check`). See implementation/2092-memory-batch-portability-and-skill-export.md.

### Phase 2093: Schedules Operational Polish — Skip Next Occurrence & Run Output Preview (Complete)

Added CAS-fenced single-occurrence skipping (`skipNext`) and bounded run output previews (`outputPreview`) across `@wanex/assistant`, `@wanex/assistant-host`, and `@wanex/assistant-ui` without expanding unattended filesystem authority or introducing polling: extended `ScheduleSkipReason` (`"manual_skip"`), `ScheduleRunRecord` (`outputPreview?: string`), `ScheduleCapabilities` (`canSkipNext?: boolean`), and `SURFACE_COMMANDS.skipScheduleNext` (canonical command count `115 → 116`) in `apps/assistant/src/{schedule,surface}/`; classified `skipScheduleNext` as `"command"` in `apps/assistant-host/src/agent-host/policy.ts`; implemented CAS-fenced `skipScheduledOccurrence()`, lookahead `findNextUnsettledOccurrence()` (updating `readStatus` and scheduler controller wakeups immediately and completing skipped `once`/final runs cleanly), and turn-scoped `readTurnOutputPreview()` (`listSessionMessages` with `turnIds: [turnId]`, single-line `≤ 240` chars) in `apps/assistant-host/src/schedule/{model,codec,occurrence-store,status,adapter,controller}.ts`; and surfaced **Skip next run** (`data-ui-schedule-skip-next`), `manual_skip` labels, and 2-line-clamped `outputPreview` (`[data-ui-schedule-run-preview]`) in `packages/assistant-ui/src/{application,ui/settings,i18n}/`. Single complete frozen verification across all P1 phases (Phases 2091–2093) passed (`pnpm verify --suite source && pnpm --filter @wanex/desktop build && pnpm security:js && pnpm security:rust && pnpm api:sdk`): all 13 architecture/hygiene/contract/distribution audits (0 violations), all TS workspace checks, `@wanex/runtime` 780/780 (+1 skipped), `@wanex/assistant-host` 97/97 files / 874/874 tests, `@wanex/app` 248/248, `@wanex/assistant` 238/238, `@wanex/tui` 144/144, `@wanex/assistant-ui` 112/112 files / 1,126/1,126 tests (0 Lunar token violations), `@wanex/desktop` 56/56 files / 368/368 tests, Rust `fmt` + `clippy` (0 warnings) + 258/258 tests, Eval harness CLI smoke (`packages: 21`, `packlistFiles: 2005`), Desktop staging build (`fileCount: 20`, `bytes: 14779367`, `hasNodeModules: false`), `security:js` 0 prod / 0 complete vulnerabilities, `security:rust` 101 crates / 0 vulnerabilities, and `api:sdk` 31 reports / 0 diff. Desktop main & renderer restart required to load updated Host and renderer bundles. See implementation/2093-schedule-skip-next-and-run-output-preview.md.

### Phase 2094: Team / Group Conversation Parity — Markdown Export & In-Thread Find (Complete)

Brought Group / Team conversations to parity with 1:1 conversations for Markdown export (`/export`) and in-thread find (`Cmd+F`) strictly within `@wanex/assistant-ui`: added `formatTeamConversationMarkdown` in `packages/assistant-ui/src/ui/conversation/export-markdown.ts`, added `findTeamMatches` and `rowAttribute: "uiTeamMessageId"` support in `packages/assistant-ui/src/ui/conversation/find-bar.tsx`, wired `ConversationFindBar` + CSS Custom Highlights + scroll-to-match into `packages/assistant-ui/src/ui/team/timeline.tsx`, and enabled `openFind`, Command Palette `find-in-conversation`, and `/export` for Team conversations in `packages/assistant-ui/src/ui/shell/app.tsx`. Focused verification passed (`@wanex/assistant-ui` `build:browser` + `check` + 3/3 files / 49/49 tests incl. `team-export-and-find.test.tsx` 3/3 and `lunar-tokens.test.ts` 0 violations; `@wanex/desktop` `check`). See implementation/2094-team-export-and-find.md.

### Phase 2095: Workbench Productivity Upgrade — Workspace Content Search (Grep) & Safe Git Discard Changes (Complete)

Upgraded the Desktop Workbench `Files & Git` tool with pure-Node bounded workspace content grep and tracked-only Git discard without adding packages, external binaries, or `shell: true`: implemented `searchWorkspaceContent` (skipping ignored dirs, binaries, `> 256 KiB` files, and escaping symlinks; capped at 2,000 files / 100 matches) and `discardWorkspaceGitPaths` (`git ls-files --error-unmatch` + `git checkout --`, strictly refusing untracked files) in `apps/desktop/src/workbench/{explorer,bridge,owner}.ts`; added **Files / Text** search mode toggle, `path:line` grep results with `@path#L<line>` chat adoption, and inline two-step discard confirmation for tracked unstaged files in `apps/desktop/src/renderer/workbench/{files.tsx,styles.css}` and `packages/assistant-ui/src/i18n/workbench.ts`. Focused verification passed (`@wanex/assistant-ui` `build:browser` + `check` + `lunar-tokens.test.ts` 2/2 0 violations; `@wanex/desktop` `check` + 3/3 files / 22/22 Workbench tests; `audit:execution-boundaries` 1,874 sources / 0 violations). See implementation/2095-workbench-content-grep-and-git-discard.md.

### Phase 2096: Desktop Tray & Menu Bar Live Status + Quick Settings (Complete)

Added event-driven live tray status/tooltip synchronization and a direct **Settings…** menu item across `@wanex/desktop` without polling or exposing private text across IPC: extended `apps/desktop/src/notifications/{bridge,ipc}.ts`, `assistant/bridge.ts`, and `preload.ts` with strictly validated `NOTIFICATION_IPC.status` (`TrayActivitySummary`: integer `running`/`waiting`/`unread` counts `0..999`, reset to zeros on dispose); added paired EN/ZH-CN tray strings and `formatStatus()` in `apps/desktop/src/localization/{resources,native}.ts`; upgraded `apps/desktop/src/tray.ts` and `main.ts` with deduplicated `refreshStatus()`, disabled active status header, dynamic tooltip, and `onOpenSettings` (`summonAssistantWindow(false, "settings")`); and aggregated live counts event-driven from `NavigationActivity.counts()`, active Team rounds, and `ConversationAttention` in `apps/desktop/src/renderer/assistant/{navigation-activity,directory}.ts`. Single complete frozen verification across all P2 phases (Phases 2094–2096) passed (`pnpm verify --suite source && pnpm --filter @wanex/desktop build && pnpm security:js && pnpm security:rust && pnpm api:sdk`): all 13 repository audits (0 violations, 1,874 production sources), all TS workspace checks, `@wanex/runtime` 780/780 (+1 skipped), `@wanex/assistant-host` 97/97 files / 874/874 tests, `@wanex/app` 248/248, `@wanex/assistant` 238/238, `@wanex/tui` 144/144, `@wanex/assistant-ui` 113/113 files / 1,129/1,129 tests (`lunar-tokens.test.ts` 0 violations), `@wanex/desktop` 56/56 files / 372/372 tests, Rust `fmt` + `clippy` (0 warnings) + 258/258 tests, Eval harness CLI smoke (`packages: 21`, `packlistFiles: 2005`), Desktop staging build (`fileCount: 20`, `bytes: 14793583`, `hasNodeModules: false`), `security:js` 0 prod / 0 complete vulnerabilities, `security:rust` 101 crates / 0 vulnerabilities, and `api:sdk` 31 reports / 0 diff. Desktop main & renderer restart required to load updated Workbench/Tray main handlers and renderer bundle. See implementation/2096-desktop-tray-live-status-and-settings.md.

### Phase 2097: P3 Artifacts, Unsigned `Wanex.app` Packaging & ASAR Preflight Fix (Complete; `proof:desktop` Lunar Migration Tracked as Phase 2098)

Validated the complete unsigned distribution and installed-product pipeline on `darwin-arm64` and fixed a real Desktop ASAR preflight regression: exported `DESKTOP_ASAR_IGNORE = /^\/terminal(?:\/|$)/` as the single source of truth in `apps/desktop/scripts/build.mjs`, updated `apps/desktop/scripts/preflight.mjs` to exclude the unpacked `extraResource` `terminal/` directory just like `packageDesktop()`, and added regression coverage in `apps/desktop/test/bundle-preflight.test.mjs`. Single complete frozen verification passed (`pnpm verify --suite all && pnpm --filter @wanex/desktop package && pnpm security:js && pnpm security:rust && pnpm api:sdk`): full `wanex verify passed` (`source` + `artifacts` incl. `@wanex/desktop test:installed`, `release:sdk` 4 packages / 31 entries / `publint+attw` 0 failures, `proof:sdk-consumers` 4/4, `proof:tui` installed line+PTY+Team proof, `audit:sdk-determinism` 4 tarballs / 0 failures), unsigned `Wanex.app` packaged & audited (`fileCount: 297`, `asarEntryCount: 3`, `asarBytes: 14598274`, `hasApplicationNodeModules: false`, `hasAsarUnpacked: false`), `node apps/desktop/scripts/preflight.mjs`, `proof:native-runtime`, `proof:server-distribution`, `security:js` 0 vulnerabilities, `security:rust` 101 crates / 0 vulnerabilities, and `api:sdk` 31 reports / 0 diff. Open blocker explicitly recorded for `pnpm preflight:distribution`: `pnpm proof:desktop` (`apps/desktop/scripts/proof.mjs`, 22 embedded Nov 13 pre-Lunar DOM scripts under `apps/desktop/src/acceptance/embedded/`) still expects deleted pre-Lunar Models/Command selectors and requires a dedicated Lunar migration (Phase 2098). See implementation/2097-p3-artifacts-and-distribution-closure.md.

### Phase 2098: Installed Desktop Proof Lunar Modernization, Snapshot-Details Fix & Distribution Preflight Closure (Complete)

Modernized the entire 22-journey installed-`Wanex.app` proof suite (`apps/desktop/{scripts/proof.mjs,scripts/provider-fixture.mjs,src/renderer/startup.ts,src/acceptance/embedded/*,acceptance/desktop/*,test/*}`) to the Lunar UI architecture without weakening security, privacy, isolation, or no-silent-failover contracts, and resolved three real regressions surfaced during closure: (1) added `retainPendingConversationDetails` in `packages/assistant-ui/src/{application/conversation/details.ts,ui/shell/use-snapshot-sync.ts}` (+ regression test in `test/conversation-enrichment.test.ts` and rebuilt `generated/client-script.ts`) so same-revision `detailsPending: true` snapshots after workspace undo no longer collapse `Edit history` and unmount `<WorkspaceChangeGroupDetails>`, plus non-visual semantic hooks in `ui/settings/models.tsx`; (2) aligned `scripts/preflight-distribution.mjs` (+ `preflight-distribution.test.mjs`) with `docs/architecture/desktop-acceptance.md` so default local `pnpm preflight:distribution` stays background-safe while `-- --interactive` runs the full CI native/performance/receipt/host-audit sequence; and (3) fixed the single-frame PTY Expect footer-before-reply race in `scripts/prove-tui-distribution.mjs` (`installedTuiCompletedReplyWait`, + real `expect` regression tests in `prove-tui-distribution.test.mjs`). Single complete frozen verification passed (`pnpm verify --suite all && pnpm preflight:distribution && pnpm security:js && pnpm security:rust && pnpm api:sdk`): `vp check` 2,737 files / 0 warnings, all 13 audits 0 violations, `@wanex/runtime` 79/79 (780+1 skipped), `@wanex/assistant-host` 97/97 (874), `@wanex/app` 36/36 (248), `@wanex/assistant` 32/32 (238), `@wanex/assistant-ui` 113/113 (1,130), `@wanex/desktop` 56/56 (371), `test:preflight-distribution` 7/7, `test:tui-script` 25/25, Rust `fmt`/`clippy` (0 warnings)/258 tests, full `wanex verify passed` (`source` + `artifacts`), full `wanex distribution preflight passed` including all 22 installed `Wanex.app` journeys (`wanex.desktop.proof-receipt` `ok: true`, `darwin-arm64`, spaces + non-ASCII path, `mode: "background"`, `windowsShown: 0`, `providerFixture.requestCount: 43`, `allAuthorized: true`, `fileCount: 297`, `asarEntryCount: 3`, `asarBytes: 14604231`, `hasApplicationNodeModules: false`, `hasAsarUnpacked: false`, `noOwnedProcessAfterRun: true`), `security:js` 0 vulnerabilities, `security:rust` 101 crates / 0 vulnerabilities, and `api:sdk` 31 reports / 0 diff. Desktop restart/reload required to load the rebuilt renderer bundle. See implementation/2098-desktop-installed-proof-lunar-modernization.md.


### Phase 2099: Universal Document & Text File Attachments Across All Models (Complete)

Enabled universal document and text/code attachments (PDF, DOCX, XLSX, Markdown, CSV, JSON, YAML, XML, and UTF-8 source files) on every conversation model without persisting raw attachment bytes in SQLite or relaxing binary media rejection: added zero-dependency `DocumentExtractor` / `createUtf8DocumentExtractor()` (UTF-8 fatal decode, NUL rejection, pure-ES2022 surrogate-safe clipping, 32k chars/doc, 64k chars/turn, 64-entry `sha256` LRU cache) and `supportsNativeProviderDocument()` (retaining native `application/pdf` on `anthropic-messages` and `openai-responses`) in `packages/runtime/src/resources/document-extraction.ts`, threaded through `@wanex/runtime` (`resources`, `execution`, `host`) and `@wanex/app`; created `createHostDocumentExtractor()` (`apps/assistant-host/src/resources/document-extractor.ts`, reusing `readPdf`/`readWord`/`readSpreadsheet`), wired into `startAssistantWebApp` (`start.ts`) and `startWorkspaceAssistantHostInternal` (`workspace.ts`) while defaulting lightweight `startAssistantHostInternal` (`assistant.ts`) to zero-dependency `createUtf8DocumentExtractor()` so `@wanex/tui`'s 3-package external closure stays untouched; validated extraction fail-closed on upload (`apps/assistant-host/src/resources/attachment.ts`), surfaced `documentsExtracted?: true` across `@wanex/assistant` and `@wanex/assistant-ui` (`projectAttachmentInput()` preserving the `Settings → Models` image-description hint when documents are attachable but images are not), and updated pre-Phase-2099 attachment-accept checks in `assistant-host.test.ts` and installed Desktop proofs (`provider-multimodal-proof.ts`, `remote-assistant-proof.ts`, `remote-media-proof.ts`). See implementation/2099-universal-document-attachments.md.

### Phase 2100: MCP Prompts & Resources End-to-End Activation (Complete)

Activated existing MCP Prompts and Resources infrastructure end-to-end across `@wanex/mcp` and `@wanex/assistant-ui` with zero cold-start overhead: added read-only, catalog-verified resource tools (`mcp_list_resources`, `mcp_read_resource` with 64 KiB text cap and `wanex.mcp.client:<id>:` binding) in `packages/mcp/src/client/runtime-client.ts` (registered in `createRegistry()` only when a connected server advertises `resources`, never colliding with remote tools, plus tests in `packages/mcp/test/catalog.test.ts`); added lazy `/`-triggered MCP prompt & resource discovery (`useMcpComposerCommands`, 30s per-client TTL cache), ordered `commands` → `skills` → `prompts` → `resources` slash sections (`packages/assistant-ui/src/ui/composer/commands.tsx`), zero-arg prompt/resource draft expansion, and a pure-Lunar `McpPromptArgumentsDialog` (`mcp-prompts.tsx`, `mcp-prompts.module.css`, `i18n/commands.ts`, `ui/shell/app.tsx`, plus `composer-mcp-prompts.test.tsx`). See implementation/2100-mcp-prompts-and-resources-activation.md.

### Phase 2101: OpenAI Responses API Conversation Adapter (`openai-responses`) (Complete)

Implemented a first-class, stateless (`store: false`) OpenAI Responses API (`POST /v1/responses`) conversation adapter across `@wanex/protocol`, Rust `wanex-system-service`, `@wanex/runtime/provider`, `@wanex/tui`, `@wanex/assistant-host`, and `@wanex/assistant-ui`: admitted `openai-effort` reasoning for `"openai-responses"` in `packages/protocol/src/model-reasoning.ts` and `crates/system-service/src/sessions/model_reasoning.rs`; implemented `OpenAIResponsesAdapter` (`packages/runtime/src/provider/adapters/openai-responses.ts`) supporting SSE text/reasoning-summary streaming, `reasoning.encrypted_content` `providerState` round-trip replay with `MissingRequiredProviderStateError` fencing, streaming + done-only function calls, native `input_image` and `input_file` (PDF) attachments, and `cached_tokens`/`reasoning_tokens` usage accounting; wired `"openai-responses"` across `model-descriptor`, `reasoning`, `usage`, `tool-result-media`, `output-policy`, `model-endpoint`, `apps/tui/src/cli/composition.ts`, `apps/assistant-host/src/provider/capability.ts`, and `packages/assistant-ui/src/ui/settings/model-dialogs.tsx`, with unit and durable multi-turn `WanexAgentRuntime` + SQLite tests in `packages/runtime/test/openai-responses-adapter.test.ts`. See implementation/2101-openai-responses-conversation-adapter.md.

### Phase 2102: Distributable Desktop Installers (DMG / ZIP), SHA-256 Manifests & Signing/Notarization Hooks (Complete)

Extended Desktop packaging to produce checksum-verified, distributable release installers—unsigned by default, with fail-closed env-gated signing and notarization hooks ready for Apple/Windows certificates: added `resolveDesktopSigningConfig()` (`apps/desktop/scripts/signing.mjs`, supporting hardened macOS `osxSign`, all three Apple `notarytool` credential strategies, Windows SHA-256 `windowsSign`, `continueOnError: false`, and `WANEX_REQUIRE_SIGNED=1`), threaded signing & release version options into `apps/desktop/scripts/build.mjs`, implemented `apps/desktop/scripts/distribute.mjs` (`pnpm distribute:desktop` producing macOS `.dmg` with `/Applications` symlink + `.zip` or Windows portable `.zip` + `SHA256SUMS.txt` + secret-free `release-manifest.json`), wired `pnpm distribute:desktop -- --skip-package` and `target/distribution/desktop/release` artifact upload into `.github/workflows/desktop.yml`, and added contract tests in `apps/desktop/test/distribute.test.mjs` (included in `scripts/preflight-distribution.mjs`). Single complete frozen verification across Phases 2099–2102 passed (`cargo fmt -- --check && cargo clippy --all-targets -- -D warnings && pnpm verify --suite all && pnpm preflight:distribution && pnpm distribute:desktop -- --skip-package && shasum -a 256 -c SHA256SUMS.txt && pnpm security:js && pnpm security:rust && pnpm api:sdk`): `vp check` 2,749 files / 0 warnings, all 13 audits 0 violations (21 packages, 1,879 production sources), `@wanex/runtime` 81/81 (`787` + 1 skipped), `@wanex/assistant-host` 98/98 (`876`), `@wanex/app` 36/36 (`248`), `@wanex/assistant` 32/32 (`238`), `@wanex/mcp` 6/6 (`30`), `@wanex/assistant-ui` 114/114 (`1,132`, 0 Lunar token violations), `@wanex/tui` 10/10 (`144`), `@wanex/desktop` 57/57 (`377`), Rust `fmt`/`clippy` (0 warnings)/`258` tests, full `wanex verify passed`, full `wanex distribution preflight passed` including all 22 installed `Wanex.app` journeys (`wanex.desktop.proof-receipt` `ok: true`, `darwin-arm64`, `mode: "background"`, `fileCount: 297`, `asarEntryCount: 3`, `asarBytes: 14636524`, `appAsarSha256: 388787c41b3108e627d2934e0d1411bf1b6ed968d31066fa69a391ced7762f47`, `noOwnedProcessAfterRun: true`, `providerFixture.requestCount: 43`, `allAuthorized: true`), verified unsigned `Wanex-0.0.0-darwin-arm64.dmg` (`145,606,088` B) & `Wanex-0.0.0-darwin-arm64.zip` (`129,777,796` B) (`shasum -a 256 -c`: `OK`), `security:js` 0 vulnerabilities, `security:rust` 101 crates / 0 vulnerabilities, and `api:sdk` 31 reports / 0 diff. Desktop main, native `wanex-system-service`, and renderer restart required to pick up the updated binaries and bundles. See implementation/2102-desktop-distributable-installers-and-signing-hooks.md.
