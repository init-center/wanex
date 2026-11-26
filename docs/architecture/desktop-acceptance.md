# Desktop acceptance

Day-to-day desktop acceptance must not show windows, take operating-system focus,
open system dialogs, send notifications, open external apps, or change the system
clipboard. Functional evidence and native interaction evidence have different
owners and must be reported separately.

## Commands and evidence

| Command | Execution | Evidence |
| --- | --- | --- |
| `pnpm test:desktop` | Unit and boundary tests, no Electron window | Policy, ownership, lifecycle and packaging contracts |
| `node apps/desktop/acceptance/lunar/close-lifecycle.mjs` | Hidden Electron with isolated HOME/userData | Window-close/cleanup ordering, repeated disposal, replacement-window IPC ownership |
| `pnpm proof:desktop` | Installed Electron with hidden windows and isolated user data | Functional journeys, real Renderer/IPC/Host, restart recovery, screenshots, UI copying through a virtual clipboard |
| `pnpm proof:desktop -- --suite native --interactive` | Explicit foreground run on a dedicated desktop runner | Actual window visibility/focus, native clipboard copying and denied clipboard reads |
| `pnpm proof:desktop -- --suite performance --interactive` | Explicit foreground run on a benchmark/CI runner | One process-cold and four warm startup samples |

The native and performance commands reuse the package accepted by the background
run. They reject a different ASAR/resource hash or platform. CI runs these suites
in order before creating the distribution receipt and auditing performance. They
are not part of ordinary local verification. Interactive integration is available
for debugging with `--interactive`; its report cannot satisfy the background gate.

Background mode uses `show: false`, non-focusable windows and, on macOS, accessory
activation with a hidden Dock entry. Every window's show/focus events are audited;
a violation fails acceptance. Hidden capture uses Electron's `stayHidden` option.
Background throttling is disabled only for hidden acceptance so streaming, paint
and input can progress. Those timings are diagnostic, never foreground performance
measurements. Performance sampling does not reset operating-system caches.

The targeted close-lifecycle script loads production IPC/lifecycle modules into
the installed Electron runtime; it is not a full packaged Host journey. The Lunar
native workbench script additionally closes a window with a live browser and
terminal, waits for browser destruction, and verifies that the owned shell exits.

All suites use isolated profiles and controlled local Provider fixtures. Existing
request ledgers, permission checks, denied-read assertions, recovery checks and
deadlines remain mandatory. Background functional acceptance keeps the existing
restart journeys; it removes repeated startup sampling from that suite.

## System effects

The main-process acceptance runtime owns scripted directory/message dialog results
and records notification/external-open intents without invoking operating-system
UI. Unscripted, invalid or unconsumed dialog results fail. No test driver is exposed
through preload or Renderer IPC; the external driver scripts results through its
main-process automation connection. Real grants and Host admission still run.

Functional automation supplies a virtual Renderer clipboard and denies native
clipboard permissions, preventing writes to the user's clipboard. It checks the
product copy actions and feedback, not OS clipboard integration. Only the explicit
native suite reads/writes/restores the real clipboard. It still records dialogs,
notifications and external-open intents, so it does not claim OS integration
coverage for those effects. Native picker, notification delivery, IME and window
chrome need targeted checks on a dedicated runner when their owners change.

Development acceptance scripts explicitly opt into background mode with
`WANEX_DESKTOP_ACCEPTANCE_MODE=background` and an isolated
`WANEX_DESKTOP_DEV_USER_DATA`. Ordinary `pnpm dev:desktop`, including an inspector
session, retains normal window presentation.

## Code ownership

- `src/acceptance/environment.ts` and `runtime.ts` own automation admission,
  window presentation and controlled system effects.
- `src/acceptance/packaged.ts` owns embedded journey/screenshot orchestration.
- `src/acceptance/embedded/` contains the existing in-package proof scripts and
  typed receipts. They remain bundled to exercise the exact installed artifact;
  moving them is an ownership cleanup, not a claim of removing their bundle cost.
- `src/renderer/startup.ts` owns real startup readiness, and `src/errors.ts` owns
  ordinary error formatting. Production helpers do not belong under proof files.
- `acceptance/` owns external Playwright scenarios and shared session setup.
- `scripts/` owns building, launching, process cleanup and report aggregation.
- `test/` owns unit and contract tests. No proof modules live directly in `src/`.

Reports are `desktop-report.json`, `desktop-native-report.json` and
`desktop-performance-report.json` under `target/distribution/desktop`. They must
not substitute for one another. Screenshots and failure artifacts remain available
for diagnosis; a passing functional test is not pixel-perfect visual approval.
Shutdown evidence includes show/focus counts, clipboard policy, controlled effects,
pending dialog scripts and violations. The installed runner requires this evidence
and checks that no owned process survives. Failures preserve their isolated run
folder; successful runs remove it.
