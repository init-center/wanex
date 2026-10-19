# Model Selection Browser Acceptance

Implemented for1839 and updated/accepted for1841. Run the production selector UI:

```sh
node /Users/asuna/workspace/my/wanex/packages/assistant-ui/acceptance/model-selection/run.mjs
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
After every save, including edit-saves 2 and 5, the model selection must reset to
blank and submit must be disabled. `resetStates` retains diagnostic observations,
but this is a required assertion, not record-only coverage. The six cases and
54 successful-run screenshots retain all original assertions and deadlines.
Search appears only in the popup, not as a second permanent field. A closed
kept-mounted popup is HTML-hidden and excluded from Tab order. No-match Enter
must keep popup/query/focus and cannot submit. Open-query locale changes preserve
the same input/focus and exact ledger. Each case also runs three full forward/
backward Tab, reopen, locale and Escape sequences, with required focus assertions.
Outside credential clicks keep focus;320px cases additionally use actual touch.
The fixture bridge changes only the injected locale/Client, resolves deferred
read-only discovery, and exposes evidence. It never sets production form values.

Only provider setup and catalog/discovery methods are allowed. Execution,
snapshot actions, attachments and resource operations fail closed. No Provider
network, paid API, file operation or real credential is used. Real Host authority
and Keychain cleanup remain the separate installed acceptance boundary.

Evidence defaults to `/Users/asuna/workspace/tmp/1839-browser`. Override with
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
The image advanced field, provider save contract, original broad driver,
behavioral assertions and original deadlines are unchanged by these interactions.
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
