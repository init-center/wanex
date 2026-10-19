# Bilingual Browser Acceptance

Run from any directory:

```sh
node /Users/asuna/workspace/my/wanex/packages/assistant-ui/acceptance/bilingual/run.mjs
```

Type-check the fixture from the repository root:

```sh
pnpm exec tsc -p packages/assistant-ui/acceptance/bilingual/tsconfig.json
```

Requires the workspace's installed esbuild, TypeScript and Desktop Playwright,
plus installed Google Chrome. Set `WANEX_BILINGUAL_BROWSER_CHANNEL` to another
installed Playwright-compatible channel when needed. No browser downloads,
dependencies or production assets are modified. Output defaults to
`/Users/asuna/workspace/tmp/1837-browser`; override with
`WANEX_BILINGUAL_PROOF_OUTPUT`. Every run writes `receipt.json`, including failures,
source hashes, request counts, geometry checkpoints and screenshot paths.

The harness compiles the actual App mount and production CSS, and imports the
actual Host response writer to serve its unchanged security headers. The server
binds only to loopback and the browser rejects other origins. Seven explicitly
named pure snapshot builders are AST-extracted from the existing renderer test;
the test module, test framework and hooks are never imported or executed.

All preference changes and navigation use real UI events. Only incoming model
stream events and introspection use the fixture bridge. The safe typed Client
permits preference updates, one exact captured detail reference and one existing
team selection. Every other action, credential operation, file upload, resource
preparation or provider mutation fails closed. Captured command output is not
executed. Native-menu/OS-dialog acceptance and real authority semantics remain
separate gates; this proof does not claim to replace them.

Six light/dark by 1440/390/320 cases exercise English and Chinese settings,
composer menus, workflows, team controls, timer accuracy, draft/focus and reader
identity, process/tool disclosures, streaming, native wheel and Radix thumb drag.
The timer is read from `textContent` behind Settings and independently required
to be visible after returning. Its single 1Hz interval must keep the same handle
across language changes and be cleared on unmount.
Assertions include exact action order, canonical preference payloads and unique
request IDs, no detail reread/subscription restart or other requests, horizontal
containment and control-label fit.
Reading continuity compares the same original message paragraph and its Y
coordinate relative to the scroll viewport, not raw `scrollTop`: legitimate
native anchoring can adjust scroll offset after localized text reflows. Stream
growth must increase content height while preserving that visible anchor and
detached ownership, with no jump to the bottom. Raw offsets remain in the receipt.
Known Radix inline style-element CSP refusals
are recorded; script or other CSP violations fail. The external stylesheet must
still hide the native scrollbar. Each root is unmounted, subscriptions cleaned,
and browser/server resources closed on success or failure.
