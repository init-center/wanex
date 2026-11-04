# Assistant library and scoped knowledge

Assistant Host owns reusable assistants, directory projects and explicit memory.
These are application records stored with Config CAS, not Runtime tools, credentials
or file grants. The generic Team kernel still owns isolated execution Sessions,
routing, delivery and cancellation.

Ordinary conversation selection and the subsequent dynamic-child-task route are
documented in [Assistant execution and delegation](assistant-execution-and-delegation.md).

## Assistant identity and execution versions

An `asst_*` identity remains stable when its name, identity, working rules, model
or tool preference changes. Current configuration and an immutable version are
published in one Config transaction. Concurrent edits return the saved version
without overwriting the draft. Archive prevents new invitations and preserves
existing memberships and history. Model availability is checked before saving a
live profile or inviting it.

A membership references an assistant ID and its initial revision. The Host selects
the current revision once for each new execution, before choosing the model, and
freezes that selection with its instruction, memory and execution binding. Recovery
uses the admitted version. Changing Settings cannot replace instructions in an
already admitted execution. Public replies resolve their author from the exact
saved turn/version rather than the latest display name.

Identity and working rules are separate fields. Markdown import updates a draft;
it does not save or execute the file. Assistant rules do not replace workspace
AGENTS.md or grant tool authority. Group pickers receive bounded profile summaries;
full identity and rules are loaded through the assistant Settings commands.

An omitted tool-preference object uses the complete default. An explicitly supplied
object must contain all four boolean preferences; partial or unknown fields are
rejected before saving. Selecting another model clears the previous model's
reasoning option. Following the default model displays that state explicitly;
it does not preserve an option from an unrelated model.

## Assistant appearance

The optional `avatarId` selects one of eight bundled portraits. IDs are validated by
Assistant; artwork and bilingual labels stay in Assistant UI. The Host normalizes
an omitted selection to a deterministic assistant-ID default when saving. Reading
an older record uses the same identity default without rewriting its immutable
version. Names, models, roles and permissions never choose or alter an avatar.
The Settings form initially offers an unused portrait where possible; repeated
portraits are allowed and do not imply shared identity.

Appearance uses the existing Config CAS transaction and immutable assistant
versions. Member lists and recipient pickers use current profiles. In-flight
responses and historical messages use the exact admitted version, so editing an
avatar cannot relabel old replies. Archive preserves the saved appearance.

The picker previews locally, Cancel/Escape discard that preview, and Apply updates
only the assistant draft. The outer Save commits; existing conflict/discard rules
apply. One decorative renderer handles settings, group creation, current members,
recipients and replies; adjacent names provide accessible labels. The picker uses
radio semantics, one tab stop, arrow/Home/End navigation, and the existing Radix
modal owner for correct nested Escape/focus behavior, with a non-alert dialog role.

SVGs are bundled by Vite as local data images under the existing CSP. There are no
remote image requests, user-supplied paths, original-painting downloads or new
Runtime/Protocol/schema dependencies. Provenance is recorded in
`packages/assistant-ui/src/assets/assistant-avatars/SOURCES.md` and `manifest.json`.

## Directory projects

A project is a directory explicitly selected through the trusted Host picker.
Its identity includes canonical path, device and inode. Aliases to the same physical
path deduplicate. Replacing a directory or changing its identity cannot silently
attach the previous directory's knowledge. No client-supplied path is accepted by
the pick command. Hosts without a picker can select an already registered project.

Each group explicitly links at most one project, using a versioned CAS record.
Choosing a directory or linking its knowledge creates no execution Session, file
grant, working-directory override or automatic import of directory contents.
Models receive the link as scope information and must use actual file authority.

Project knowledge is available only to linked groups. A user may deliberately
save a source message into project knowledge while its group is linked; the source
retains its group and message revision. Unlinked group messages cannot become a
project source through a forged scope. Automatic suggestions always stay in the
originating group, including when a project is linked.

## Memory lifecycle

Records have stable IDs, revisions, explicit scope and captured source evidence.
The supported scopes are an assistant, a group, and a directory project. Saved
records, pending candidates and forgotten/ignored records have distinct states.

- Explicit saving/editing writes a current record and immutable revision together.
- Suggestions are off by default. Enabling them exposes a bounded proposal tool;
  it creates pending group candidates and cannot edit identity, rules or grants.
- Pending candidates never participate in recall. Confirmation, ignoring and
  replacement are explicit decisions. Replacing a saved value and settling its
  candidate happen in one CAS transaction. Changed targets require review again.
- Forgetting removes the record from subsequent recall and suppresses its current
  and historical source messages against automatic resurrection. Old request
  evidence and conversation history remain. The UI does not expose old revision
  text through the forgotten record's history endpoint.
- Disabling recall keeps saved records manageable; disabling suggestions retains
  existing candidates for review.

Recall balances the eligible scopes by recency within ten records and 16 KB of
text. It does not claim semantic search or model attention. Collections, source
previews and revision reads have explicit bounds; there is no background daily
synthesis or vector index to invalidate.

## Actual request evidence and revocation

Before admission the Host freezes the exact selected records, revisions, scope
and project link in an immutable usage record. The instruction context and native
execution binding reference its digest. An in-flight configuration edit does not
rewrite this evidence. A new execution re-evaluates the saved records.

Before every controlled Provider compilation, the Host checks live membership,
group state, forgotten records, the frozen project association and directory
identity. Revocation stops the next controlled send. Already transmitted requests
and completed effects cannot be retracted by forgetting or unlinking.

The request disclosure resolves only the exact owning Session/turn and verified
usage binding. It requires a durable Provider invocation and describes the memory
in that request; it never claims the model actually used or trusted each record.
Memories are source data and cannot become tool authorization or override rules.

## UI and verification

Settings contains the assistant list and editor. Group creation selects existing
assistants and supports creating one in place while retaining the group draft.
Group details contains member management, group conclusions and explicit project
linking. Memory drafts and conflicting edits are retained; navigation asks before
discarding changes. Modal pending states prevent duplicate saves and communicate
when closing is unavailable.

The group-sources dialog owns its current project query and memory navigation
guard. Closing unmounts that lifecycle; switching groups creates a new one. A null
association clears the project, stale completions cannot restore it, and failed
reads offer an explicit retry. Tab and close navigation retain unsaved memory
until Keep/Discard is resolved; an active mutation blocks leaving. Nested portals
and explicit initial/return focus keep keyboard interaction in the current modal.
Source tabs use arrow/Home/End focus movement with manual activation. Displayed
authors use captured names, participant names or localized kinds, never raw IDs;
long names and paths wrap within narrow dialogs.

Sibling project readers in the same App root share only a concurrent read of the
same conversation. A settled promise is removed immediately, so reopening still
checks the current association. Different group IDs remain independent. This
read-only coordination does not change mutation admission or duplicate-save fences.

Tests use native persistent storage and a local HTTP Provider. They cover identity,
atomic membership, actual request snapshots, isolation, candidate confirmation,
source suppression, directory identity, live revocation and restart. The Electron
journey uses isolated data and local inference fixtures. Its directory fixture
invokes the trusted picker owner with a controlled selection; it does not certify
automation of the OS folder dialog. Visual evidence is distinct from functional
assertions and user visual approval.

## Earlier delivery evidence — 2026-10-27

The final production-source checks passed. The table records this change's scope;
it does not claim a new full-repository release or installed-distribution gate.

| Check | Result |
| --- | --- |
| Native system-service tests | 215 passed; strict all-target Clippy passed |
| Storage / Team / App tests | 100 / 38 / 159 passed |
| Assistant / Host tests | 161 / 572 passed |
| UI / Desktop tests | 663 / 246 passed |
| Type checks | Protocol, Storage, Team, App, Assistant, Host, UI and Desktop passed |
| Generated assets and contracts | Browser asset check, RPC generation, 222-command ownership audit and 31 SDK reports passed |
| Scoped lint and whitespace | Passed |

Final actual Electron evidence is in
`target/team-desktop-proof/run-DFpmX1/result.json`, with screenshots in the same
directory. It records eight local fixture requests, no collected page/key errors
and complete owned-process cleanup. Both creation paths, project/group knowledge,
streaming, approval, stopping, controlled failure, targeted discussion, historical
execution/request evidence, archiving and restart are exercised. The 390px capture
waits for the drawer transition to finish and checks composer bounds before taking
the screenshot. The earlier `run-z4hZDS` functional journey also passed, but its
immediate resize screenshot captured a transition and is not the final narrow
visual evidence.

Intermediate failures remain recorded separately. In particular, generic public
projection initially included private Session handles, and two sibling details
components shared a React key. The final version keeps generic projection private,
supplies execution references through the Host projection, uses distinct component
keys and tests both boundaries. Original assertions and deadlines remain in place.

The approved HTML remains a target mockup. Its copied design directory includes
`DELIVERY.zh-CN.md` to distinguish implemented functionality from later extensions.
Current recall is bounded saved-text selection, not semantic search, whole-folder
indexing, automatic daily synthesis, cross-host synchronization or universal undo.

## Assistant/group polish follow-up — 1870

The follow-up fixes empty group-picker artifacts, editor-surface mismatches,
capability switches and shared native scrollbar styling. It also closes model
reasoning resets, strict explicit tool preferences, memory navigation guards and
the concurrent project-read race between group details and sources.

Final UI validation: 51 files / 676 tests; Assistant and Host suites in this round:
162 / 572 tests. Assistant, Host, UI and Desktop checks pass, along with scoped
lint/format and generated browser resources. This is not a new whole-repository
Runtime/Rust/SDK or installed-distribution acceptance.

Final actual Electron evidence is `target/team-desktop-proof/run-FQWYX6/result.json`:
eight local fixture requests, no collected page/key errors and complete owned-
process cleanup. Twenty-four final polish screenshots cover six language/theme/
width configurations at 1440/768/390, including the scrolled working-rules field.
The journey verifies sticky footer geometry, shared scrollbar computed styling,
Space-operated switches, actual reasoning forwarding, nested modal focus/return,
dirty-memory Keep/Discard and the linked project in narrow sources. Captures wait
for finite entrance transitions; continuous status animations remain active.
The trusted directory-picker fixture is controlled; the OS picker is not driven.

Earlier partial and failed runs remain evidence of found issues, not final
acceptance. In particular, `run-4plCie` and `run-2gHbce` passed their then-current
assertions, but later screenshot review found the bottom/footer edges and the
concurrent project-read race. The final run includes explicit assertions for
those corrections. Visual review supports this bounded polish; it is not user
approval of pixel-perfect fidelity across the entire application.

## Avatar integration acceptance — 1882

Eight approved SVGs now ship in the application. Final affected validation passes:
Assistant 163 tests, Host integration 13 tests, UI 685 tests, and Assistant/Host/UI/
Desktop type checks with generated-asset verification. Real Electron evidence is
`target/team-desktop-proof/run-abrWv7/result.json`: eight local fixture requests,
zero collected errors and complete owned-process cleanup. The portrait chooser
was checked in twelve Settings/nested-group states across two locales, both themes
and 1440/768/390 widths. Historical Ada remains after the same assistant is changed
to Mona and the app restarts. This is scoped dev-client acceptance, not a new
whole-repository or packaged release gate.

## Relevant recall — 1892

Saved records are retrieved against the exact public source message captured in
member admission. The Host validates the source group/member boundary, normalizes
bounded English words and Chinese character pairs, excludes common function words
and ranks lexical matches with frequency/length weighting. Recency breaks ties;
it does not make an unrelated record relevant. No match means no injected memory.
Only confirmed records from the assistant, current group and explicitly linked
project participate; pending suggestions and other groups never enter the pool.

Existing limits remain ten records and 16000 bytes. The immutable usage record
captures source identity/query digest and selected record text/versions once.
Resumption uses this evidence; edits affect subsequent admissions. Forgotten
records, revoked membership and changed project links retain their existing live
checks. This is bounded lexical retrieval, not embedding search or cross-language
semantic matching, and it makes no extra Provider request.
