# Model reasoning controls

The control chooses a declared request parameter. It does not alter prompts or
promise that internal reasoning will be exposed. “Model default” omits the control
parameter; it is not an alias for off, medium, or a particular token budget.

## Capability acquisition

- Codex: its models manager combines a bundled catalog, an identity-scoped cache,
  and a server catalog. The app-server `model/list` exposes ordered supported
  efforts and a default. Ordinary OpenAI `/models` is a different contract.
- ZCode: builtin provider configuration declares options and API mappings; the
  endpoint-scoped source supports remote releases and an active/last-known-good
  cache. Personal configuration can override it.
- OpenCode: models.dev `reasoning_options`, provider transformations, compatibility
  rules and user variants supply named bundles of provider parameters.

Wanex extends its existing models.dev catalog and validated cache rather than
creating a second model registry. Exact declarations supply ordered effort values;
provider integrations supply wire modes. A reasoning boolean or a familiar ID is
not evidence for particular values. Older cached catalogs may use a bundled
capability for the exact provider/model only when the cache has no capability
evidence. Explicit withdrawal and a model absent from a refreshed catalog never
revive bundled tiers. The resulting descriptor and choices are hashed into each
execution binding. Catalog refresh and startup update configured official
endpoints and explicit custom templates with CAS, never admitted execution
bindings. Provider declarations and manual overrides retain their precedence.

The bundled descriptor snapshot retains its existing model/modalities/limits and
adds reasoning declarations from the models.dev API read on 2026-10-25. The catalog
generator now projects these fields on subsequent full refreshes. Claude adaptive
mode uses an explicit official-model integration table; legacy budget models use
1024/2048-token presets, both below the runtime's default 4096 output limit. The
output limit remains authoritative and an invalid budget fails before network IO.

Explicit model discovery can retain capability metadata in a bounded ten-minute
Host cache keyed by preset, exact base URL and credential identity. It never saves
an endpoint or performs inference. Saving a provider uses only the matching
snapshot. A new snapshot replaces omitted declarations, while an unchanged saved
endpoint remains usable offline. Custom requests cannot masquerade as discovered
metadata: advanced settings create a declaration marked `source: custom`.

Recognized discovery metadata:

- DeepSeek's documented `effort.supported_levels` and `default_level` on its
  official preset. `none` is the documented off state, separate from the listed
  enabled efforts.
- Custom OpenAI-compatible endpoints may explicitly return
  `supported_reasoning_efforts` (strings or app-server-shaped `reasoning_effort`
  entries), or the opt-in `wanex_reasoning` declaration. These are optional
  extensions, not a claim that ordinary OpenAI model listings contain capabilities.
- An ID-only response is unknown. Advanced custom settings allow exact documented
  effort values and the choice of OpenAI or DeepSeek wire mapping. An explicit
  disabled declaration persists as such. Automatic removes a custom override and
  returns to discovered metadata or unknown capability.

## Execution and UX

The protocol owns a bounded declarative `ModelReasoning` contract. There are no
arbitrary JSON parameter dictionaries, expressions, or universal hardcoded tier
lists. Options retain source order; IDs and wire values are validated separately.

The input toolbar displays one compact, accessible radio menu for the active
model. It uses the existing menu geometry, keyboard focus and touch behavior.
Unknown or explicitly disabled capabilities show no control. Known names are
translated; future declared names remain literal. Legacy budgets display their
actual token counts. Controls do not modify the text draft or remount the composer.

The active-model command accepts an optional reasoning selection with the exact
endpoint digest. A native Config CAS fences both the endpoint revision and active
model revision, so a stale menu cannot overwrite a changed credential/model or
reactivate a previous model. Selection is remembered per configured endpoint.
Provider edits preserve a compatible choice for the same model; unsupported choices
return to model default. Changes affect subsequently admitted work only.

Runtime serializes the selected option and its complete capability into the
endpoint digest and turn execution binding. Storage and native admission validate
membership, bounds, protocol compatibility and digest integrity. Tool iterations,
waiting approvals and recovery build adapters
from that frozen binding. They never consult the new live preference or replay a
completed operation to change its effort.

Adapters map the frozen choice as follows:

| Contract | Request fields |
| --- | --- |
| OpenAI effort | `reasoning_effort` in Chat Completions |
| DeepSeek effort | `thinking.type` plus enabled `reasoning_effort` |
| Claude adaptive effort | `thinking.type: adaptive`, `output_config.effort` |
| Claude legacy budget | `thinking.type: enabled`, `budget_tokens` |
| Gemini level / budget | `generationConfig.thinkingConfig.thinkingLevel` / `thinkingBudget` |

Official OpenAI effort models use `max_completion_tokens`; legacy/custom
compatible requests retain their existing output-limit mapping. Wanex does not
currently have a Responses conversation adapter. Adding one must map
`reasoning.effort` through that adapter, not send Responses fields to Chat
Completions. Provider rejection remains visible and is not silently downgraded or
retried at another effort.

## Evidence and verification

The automated functional tests cover actual adapter bodies, native persisted turn
bindings, preference restart, stale configuration fences, explicit custom
configuration/clearing, unknown metadata and discovery scope isolation. The
packaged desktop proof is `apps/desktop/acceptance/reasoning/inspect.mjs`. It uses
an isolated real macOS application and a local controlled provider to verify the
UI and captured HTTP bodies, including a setting change between the two requests
of one tool loop. It also exercises model switching, unknown capabilities,
English/Chinese, keyboard dismissal, dark/narrow layout, restart and credential
cleanup. It does not establish live account access or model quality.

Primary API references checked on 2026-10-25:

- <https://learn.chatgpt.com/docs/app-server>
- <https://developers.openai.com/api/docs/guides/reasoning>
- <https://platform.claude.com/docs/en/build-with-claude/effort>
- <https://platform.claude.com/docs/en/build-with-claude/thinking>
- <https://api-docs.deepseek.com/api/list-models/>
- <https://api-docs.deepseek.com/guides/thinking_mode/>
- <https://ai.google.dev/gemini-api/docs/thinking>
- <https://opencode.ai/v2/docs/models>

The 2026-10-25 focused run passed the provider/configuration/native-storage and UI
functional suites (146 tests), the native reasoning validation test, TypeScript
checks for Protocol/Storage/Runtime/App/Host/UI/Desktop, SDK API report generation,
and the execution boundary audit. Packaged macOS acceptance captured nine local
inference requests: default omission; high on both sides of a tool call despite
switching the live choice to low; low on the next turn; another model's max;
unknown capability default; manual high; explicitly disabled default; reset to
default after restart. Three fixture model-list GETs, bilingual menus, stable dark
narrow screenshots, keyboard dismissal and credential cleanup passed. No paid
provider or production profile was used. An intermediate proof submitted the next
message before the displayed stream had settled and hit the existing queue-mode
rejection; the proof now waits for the terminal state, without changing timeouts
or production queue semantics. Its isolated credential was removed through the
application before the accepted rerun.

## Capability templates and refresh completion

Custom OpenAI-compatible connections can explicitly select a catalog-backed OpenAI
or DeepSeek thinking template. This chooses only the thinking contract, keeping
the actual endpoint/model ID, credentials, other capabilities and permissions.
No model-name heuristics or substring matching are involved. The precedence is:
manual declaration (including disabling the picker), endpoint provider declaration,
explicit template, and the official preset catalog. An unavailable saved template
remains visible as a reference; it does not manufacture options.

The App owns per-endpoint acquisition and notification state in
`wanex-app.modelEndpoint.reasoningState.*`. It is outside Runtime descriptors and
immutable execution bindings. Provider replacement writes the template and model
configuration atomically. Admission still binds only the resulting executable
capability and selected option. Runtime, native schemas and credentials have no
new responsibility for settings UI state. Credential replacement reconciles the
final executable selection before recording its immutable endpoint intent. An
exact prior endpoint graph and native revision conditions reject concurrent
selection/configuration changes, so a successful write cannot disagree with
credential recovery evidence.

A saved provider detail offers **Refresh thinking options**. This action performs
one bounded, credential-scoped model discovery sequence and a conditional atomic
update of affected endpoint capabilities and reset notices. It never invokes
inference, saves/rotates credentials, replaces other model settings or changes the
active endpoint. Endpoint and acquisition-state revisions fence concurrent manual
edits; the existing discovery identity fences credential and connection changes.
Transport/protocol errors preserve the prior configuration. A no-op verifies its
captured revisions without writing a new revision. Startup/catalog refresh groups
independent connections to respect native mutation limits.

An explicit empty effort declaration or null opt-in declaration withdraws options.
An ID-only listing supplies no effort evidence: the chosen template or official
catalog may still apply, while an old provider-derived declaration is removed when
no fallback was chosen. A missing model withdraws the capability for that saved
endpoint. A refreshed models.dev entry carries `reasoningKnown` to distinguish an
explicit empty declaration from old cached metadata with no evidence. A catalog
refresh does not override an endpoint's provider declaration; refresh the provider
to update that declaration.

All configuration owners reconcile the saved choice by ID, wire value and wire
mode. A removed choice, changed value/mode or withdrawn capability resets it to
model default. The App persists a bounded semantic notice with the old choice and
reason, scoped to the same endpoint/model/protocol. The input area explains the
reset even when the picker disappears; the notice survives restart until explicit
acknowledgment or a new selection. It does not claim that a completed file/tool
effect was reverted. An in-flight tool loop continues with its admitted settings.

The focused completion run covers templates, precedence, credential-free refresh,
withdrawal, restart/acknowledgment, value changes, failed transport and concurrent
manual edits, plus simultaneous credential rotation/value changes and a
selection change during credential staging. The packaged macOS proof is
`apps/desktop/acceptance/reasoning/refinement.mjs`; it checks actual request bodies,
three provider saves versus independent discovery-only refreshes, a withdrawal
between two requests of one tool loop, unknown-capability feedback, bilingual dark
narrow layout and credential cleanup. The original reasoning proof is rerun against
the same packaged application. All providers are local controlled fixtures, with
no paid inference or production-profile changes.
