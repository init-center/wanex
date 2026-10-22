# Operation activity acceptance

Run from the repository root with existing workspace dependencies and Chrome:

```sh
node packages/assistant-ui/acceptance/operation-activity/run.mjs
```

`WANEX_ACTIVITY_PROOF_OUTPUT` overrides `/tmp/wanex-operation-activity`.
`--baseline` captures the existing application before changing production code.
The runner owns and closes its local server/browser. It uses the real App and
Host CSP with deterministic snapshots, blocks foreign origins, and makes no
Provider requests or installed-profile changes.

Twelve cases cover 1440/768/390px, light/dark and en/zh-CN. Assertions cover
collapsed single metadata, no empty disclosure, keyboard expansion, delayed
loading, safe read failure/retry, locale changes without rereads or remounts,
reader choices across settlement, visible failure state, 44px mobile targets,
viewport bounds and a read-only action ledger. Screenshots show collapsed,
loading and expanded states; each case writes its CSP baseline.

The existing Radix ScrollArea attempts to insert one blocked viewport style.
The runner asserts that exact style and one blocked inline-style event, then
requires no new CSP violations during interactions. Host CSP remains unchanged;
the production stylesheet already contains the viewport suppression rules.

This validates the browser UI boundary with fixtures. Host projection/detail
authority and Assistant batching have separate tests. It is not an installed
Desktop, native window or real Provider acceptance claim.

Run `node packages/assistant-ui/acceptance/operation-activity/run.mjs --summary`
for the top-level process-summary sequence. It covers running tool activity,
completion after a tool, and completion after reasoning in the same twelve
configurations. Assertions check localized completion, absence of a settled
leading icon, trailing arrow geometry/rotation, stable focused button and reader
choices across settlement/language changes, nested details, coarse-pointer
targets and no new CSP violations. `--summary --baseline` captures the previous
appearance without the new behavior assertions. Each case saves three images.
