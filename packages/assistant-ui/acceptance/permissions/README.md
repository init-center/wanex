# Permission editor browser acceptance

Run from the repository root with the existing workspace dependencies and Chrome:

```sh
node packages/assistant-ui/acceptance/permissions/run.mjs
```

`WANEX_PERMISSION_PROOF_OUTPUT` overrides the output directory; otherwise results
go to `wanex-permissions` in the OS temporary directory. The runner writes a JSON
receipt and screenshots. It starts and closes its own local HTTP server and browser.

The fixture mounts the production App with deterministic in-memory snapshots and
an action ledger. It uses the actual Host CSP response helpers and blocks requests
to other origins. It makes no Provider requests and changes no installed profile.

The eight cases cover 1440px and 390px, English and Chinese, light and dark themes.
They check separate mode/folder actions, inline count/arrow geometry, viewport fit,
44px touch targets, keyboard traversal and focus restoration, exact permission
payloads, safe failure and retry, and retained editor state after add/edit/remove.
An asynchronous fixture response exercises disabled controls and focus recovery.
The failure check inspects the whole page for raw diagnostics.
Same-name folders have distinct complete paths, including a long Chinese path.
Assertions check that paths remain visible without clipping, ellipsis or hover,
and that each access control is described by its corresponding path.

CSP assertions compare against the initial page, before the permission popup opens.
The existing conversation Radix ScrollArea attempts to insert one blocked inline
style at initial render; its suppression rules already ship in external CSS.
The receipt retains that baseline. Permission interactions must add zero CSP
violations, and the page must have zero uncaught exceptions.

These checks validate the browser UI with fixtures. They do not constitute an
installed Desktop or native window acceptance run.
