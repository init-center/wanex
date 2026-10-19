# Model Selection Browser Acceptance

## 1847 Visual Calibration

The final 1847 browser run is at
`/Users/asuna/workspace/tmp/1847-browser/receipt.json`: six light/dark and
320/390/1440 cases, both languages, 174 screenshots. It retains all inherited
payload, reset, discovery, draft, focus and CSP assertions. Additional checks
cover decorative brand marks, unknown-provider fallback, no duplicate Cloud
icons, 1.75px Lucide stroke, 10px controls, 12px compact confirmations, named
icon-only catalog refresh and stable loading geometry. Search uses a single
visible rounded focus outline. Chinese draft-confirmation screenshots are added.

The inherited global bilingual runner also passes six cases and 144 screenshots
at `/Users/asuna/workspace/tmp/1847-bilingual-browser/receipt.json`, retaining
reader, timer, ledger, scrollbar and cleanup checks. Actual installed Desktop
acceptance remains separate; this injected Client is not authority evidence.

Implemented for1839, accepted for1841/1843, and adapted for1845 list/detail management. Run the production selector UI:

```sh
WANEX_MODEL_SELECTION_PROOF_OUTPUT=/Users/asuna/workspace/tmp/1845-browser node /Users/asuna/workspace/my/wanex/packages/assistant-ui/acceptance/model-selection/run.mjs
```

Fixture type-check, without running a browser:

```sh
pnpm exec tsc -p packages/assistant-ui/acceptance/model-selection/tsconfig.json
```

The harness bundles actual `ModelsSection`, production CSS, private Base UI
model Combobox and unchanged other Radix selects. Its wrapper owns root theme, portal container and I18n
provider. The actual Host response writer serves unchanged strict CSP headers;
scripts and CSS are external, with no inline-style exception or forced clicks.

Six light/dark by 320/390/1440 cases each exercise English and Chinese. Coverage
includes catalog/search selection, refresh candidates, explicit custom discovery,
manual entry and return to selection, exact save payloads, missing saved IDs,
draft/focus/DOM continuity, and late discovery replies after address, credential
and Client changes. All field changes use native browser input and selection events.
Credential drafts must clear on preset, address, edit-target, cancel and Client
boundaries; they remain intact on same-Client locale changes. Client replacement
also resets the edit target/preset/model. Late old-Client candidates must not
appear in the new Client's selector. The test explicitly reopens the saved
provider and enters its URL before a new key for subsequent discovery/save.
After every save, including edit-saves 2 and 5, the form must unmount and the
saved connection's details must be selected. The harness explicitly opens Add,
then requires blank credential/conversation/image fields and disabled submit.
`resetStates` retains both saved identity and blank-form observations; these are
required assertions, not record-only coverage. All original assertion coverage,
deadlines and16 screenshot groups remain, with additional list/detail and draft
confirmation screenshots for1845.
Search appears only in the popup, not as a second permanent field. A closed
kept-mounted popup is HTML-hidden and excluded from Tab order. No-match Enter
must keep popup/query/focus and cannot submit. Open-query locale changes preserve
the same input/focus and exact ledger. Each case also runs three full forward/
backward Tab, reopen, locale and Escape sequences, with required focus assertions.
Outside credential clicks keep focus;320px cases additionally use actual touch.
The fixture bridge changes only injected locale/Client/onboarding composition, resolves deferred
read-only discovery/catalog refresh, and exposes evidence. It never sets production form values.

Catalog refresh settles only through explicit fixture controls. Pending, success
and failure keep the draft editable and feedback beside the header; refresh does
not save or change the active provider. Discovery stays hidden without a standard
provider credential, accepts a saved credential during edit, and permits custom
discovery with a valid URL and no key. Popup search has no Search icon.
Conversation and image searches are scoped by their bilingual popup labels,
including hidden and DOM-identity checks, because both popups stay mounted.
Every case opens the image disclosure and immediately uses native Tab/ArrowDown,
then closes/reopens it for pointer selection. No sleep, animation wait or forced
focus masks disclosure content being temporarily excluded from keyboard traversal.

Optional image suggestions are projected separately from conversation models.
The proof chooses an image ID, preserves it while collapsed and across locale
changes, saves it, edits and saves it unchanged while collapsed, then explicitly
clears it and verifies the saved image endpoint disappears. Custom image entry
remains manual. Image selection and clear never save or run inference implicitly.
The added provider preserves the existing active default; first-provider and
active-edit saves retain their original true-default payload assertions.
Each case has eight explicit saves, one removal, six discoveries and two refreshes;
nine snapshot notifications reflect only the explicit provider mutations.

## 1845 Navigation Coverage

An empty provider list opens the direct form, including onboarding. Configured
initial load after Client replacement marks the active provider selected with no
form; narrow layouts expose its details through the list selection. Provider
selection uses the navigation button inside each metadata row;
edit and confirmed removal use the selected detail header. Narrow cases exercise
Back to providers and explicit selection; navigation never calls Client methods.

Dirty cancel and navigation require inline keep/discard confirmation. Keeping
retains the actual form and credential draft; locale changes preserve the pending
confirmation and form identity. Discarding unmounts the draft and clears credentials
before editing another connection. Every save proves detail identity and form
absence before explicitly opening the blank Add form for the inherited reset
assertions. Pristine edit Save is disabled; the unchanged-image save explicitly
changes and restores the image choice, preserving its original exact payload.

The installed selection proof follows the same list/detail/edit navigation,
explicit Add reset, dirty-cancel keep/discard, restart identity and canonical
credential cleanup. Existing broad Desktop provider proof helpers retain their
transactions and deadlines while opening Add before new-provider entry and
selecting the connection before header edit/remove. Editable-form readiness uses
credential/model controls; actual save still requires enabled submit. Editing
does not require a preset selector because the provider identity is fixed.

The fixture uses the production Settings page classes and Models section attribute,
reserving the global navigation grid column. Both 1440px cases require the actual
1120px Models content width. The inherited bilingual fixture supplies the full
App/navigation screenshot context. No application CSS is copied or overridden.

The final 1845 selector run at 2026-10-19 06:24:55-06:25:40 UTC passed all six cases:
168 screenshots (the original 96 plus list/detail/confirmation groups), 48 save-reset
checks, 114 geometry checkpoints and the 18 repeated focus sequences. Aggregate
explicit operations remain 48 saves, 6 removals, 36 discoveries and 12 refreshes,
with 54 snapshot notifications and no inference or remote requests.
Narrow list/details/confirmation and wide light/dark details/image-editor
screenshots were inspected. Final evidence is
`/Users/asuna/workspace/tmp/1845-browser/receipt.json`; its
`current-source-check.json` confirms current ModelsSection/fixture/runner/Host
hashes and independently rebuilt JavaScript/CSS hashes all match the accepted run.

The original mobile selected-row focus failure is preserved at
`/Users/asuna/workspace/tmp/1845-browser-before-back-focus-fix`; the intermediate
six-case pass is at `/Users/asuna/workspace/tmp/1845-browser-before-blocked-fix`.
All return/back focus assertions, dirty keep/discard, native disclosure keyboard
paths and deadlines remain required; no sleep or forced focus masks failures.

The final inherited bilingual run at 06:25:55-06:26:29 UTC passed all six cases and
144 screenshots at `/Users/asuna/workspace/tmp/1845-bilingual-browser/receipt.json`.
All reader/timer/ledger/scrollbar/cleanup assertions remain intact. Full App wide
English Models and narrow Chinese list screenshots were inspected. Its earlier
pass is archived at
`/Users/asuna/workspace/tmp/1845-bilingual-browser-before-final-focus-fixes`.

The two affected Desktop proof test files pass all 12 tests. Their fixtures now
model selection before header actions, form unmount after save, explicit Add,
asynchronous edit commits and initially disabled pristine edit Save. All invalid
session/operation/transient/duplicate-row/wrong-text evidence cases and disabled
submit negatives retain their original assertions and deadlines. The media
disabled-save negative now times out at the explicit enabled-submit stage.
Browser fixture and Desktop source/test TypeScript checks, runner/installed spec
syntax and scoped whitespace checks pass. Installed execution remains the
parent's serial packaged-proof gate; these changes do not claim that gate ran.

## 1843 Browser Results

The final 2026-10-19 selector run at 03:41:32-03:42:08 UTC passed all six cases:
96 screenshots (including the original 54), 48 save-reset assertions, 60 geometry
checkpoints, and all 18 inherited repeated focus sequences. Aggregate explicit
operations were 48 saves, six removals, 36 discoveries and 12 catalog refreshes,
with 54 snapshot notifications. No inference or remote requests occurred.
Representative screenshots across both themes and all three widths were visually
inspected, including pending/failure feedback and image search/edit/clear states.
The fixture type-check, runner syntax and scoped whitespace checks passed.
Final evidence is at `/Users/asuna/workspace/tmp/1843-browser/receipt.json`.
After this run, the current ModelsSection, fixture, runner and Host source hashes
all matched the receipt. No acceptance checks or deadlines were relaxed.

The disclosure keyboard failure and original bundle are retained at
`/Users/asuna/workspace/tmp/1843-browser-before-image-readiness`. The parent-owned
scoped disclosure transition fix passes immediate native Tab/ArrowDown and
pointer opening without sleeps or forced focus. The subsequent passing bundle is
archived at `/Users/asuna/workspace/tmp/1843-browser-pre-provider-retry`.
That earlier 03:38:35-03:39:12 UTC pass is pre-final evidence: `models.tsx` changed
during it for provider-list retry work. The final run above verifies the settled
source without overwriting either historical archive.

The unchanged inherited bilingual harness passed all six cases at
03:39:56-03:40:30 UTC on the same date, producing 144 screenshots at
`/Users/asuna/workspace/tmp/1843-bilingual-browser`. Its reader, timer, request
ledger, scrollbar, containment and cleanup assertions remain intact. Narrow
Chinese and wide English Models screenshots were inspected. This inherited
coverage complements the final selector rerun after provider-list retry settled.

Only provider setup and catalog/discovery methods are allowed. Execution,
snapshot actions, attachments and resource operations fail closed. No Provider
network, paid API, file operation or real credential is used. Real Host authority
and Keychain cleanup remain the separate installed acceptance boundary.

Evidence defaults to `/Users/asuna/workspace/tmp/1845-browser`. Override with
`WANEX_MODEL_SELECTION_PROOF_OUTPUT`, which must remain outside the repository.
The runner writes compiled assets, screenshots, source/bundle/CSS hashes, exact
Client and HTTP ledgers, geometry checks, CSP observations and `receipt.json`.
Failures retain DOM and screenshot evidence. Browser, roots, deferred requests
and the loopback server are cleaned up on completion or failure.

Use an already installed Chrome; no browser download or dependency change is
performed. `WANEX_MODEL_SELECTION_BROWSER_CHANNEL` may select another installed
Playwright-compatible channel. Expected Radix inline style-element CSP refusals
are recorded; script, style-attribute and all other CSP violations fail.

## Intentional Proof Interaction Changes

Desktop startup and provider helpers distinguish an editable form from a valid
submission. Before choosing a model and after reset, they observe
`data-ui-provider-saving="false"` and enabled picker/input controls, not an
enabled submit button. Actual submissions still require the submit button to be
enabled after all fields are populated. Synthetic input/change events use the
existing native setters and yield to React's commit before readback. Fixture
IDs explicitly activate the scoped manual button before querying the input.
Native Desktop proof helpers re-query the committed form and preset control
after intentional preset remounts; they never fill a detached old form or wait
on its old trigger. Media-routing edit/restore helpers also await the new form
and an enabled submit button before dispatch. Browser locators remain live across preset/edit remounts.
Remembered DOM identity is asserted only across same-source locale changes.
The provider save contract, original broad driver, behavioral assertions and
original deadlines are unchanged by these interactions. The1843 image checks use
the optional picker/disclosure and explicit clear action, not an enable checkbox.
The browser harness follows the same readiness/submission distinction.
The model Combobox uses an aria-hidden native form bridge, not a manual input.
Manual-input absence assertions distinguish that bridge; exact FormData values
and every disabled-submit/reset assertion remain required. Combobox keyboard
selection uses its search input plus arrows/Enter, while ordinary Radix fields
retain their original keyboard helpers. Pointer options are tested separately.
The private model widget belongs to Settings' page focus owner; it does not
promise arbitrary Radix-dialog composition. Unit coverage includes the actual
useFocusBoundary, and installed acceptance exercises actual Settings traversal.
Its post-save blank-selection/disabled-submit check is a separate behavioral
assertion, not an interaction-readiness wait. Reviewed boundary-fix acceptance
is rerun only against sealed source; no cross-Client draft retention
is assumed as a substitute for the required credential and edit-target reset.

The isolated installed selection proof runs serially after `pnpm proof:desktop`:

```sh
pnpm --filter @wanex/desktop exec tsx scripts/proof-selection.mjs
```

Use `tsx`, like the original proof, because its packaging helpers import workspace
TypeScript. `WANEX_SELECTION_OUTPUT` can preserve evidence outside the repository.
The proof searches inside the opened selector and chooses via keyboard, including
real Settings Escape/forward/backward Tab and focus after restart. It uses
exactly one authenticated local model-list GET, no inference,
persists the selected model and Chinese preference across restart, and removes
the fixture connection through the canonical credential cleanup owner.
