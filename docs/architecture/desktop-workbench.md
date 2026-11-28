# Desktop workspace tools

Browser and terminal are explicit local user tools in the right workspace panel.
They are available in the local desktop Client, not remote connections or the web
harness. They share the selected local Client lifetime and close when that Client
unmounts, reloads, crashes or the window closes. They do not expose a new model
tool, inherit a conversation permission grant or execute prototype sample commands.

The window's `closed` event releases its IPC handler, captured WebContents
listeners and workbench owner exactly once. Disposal never reads WebContents
through a destroyed BrowserWindow; repeating an old disposer cannot remove a
reopened window's handler. App shutdown transfers owned handles before cleanup,
attempts all detach/service closers even on failure, and releases assistant
locations before their borrowed server connections. Unexpected cleanup failures
remain errors after the remaining owners have settled.

Lunar's one panel-width token owns both the grid track and the actual sheet:
420px normally, min(620px,44vw) for tools. At <=1180px the panel overlays the
conversation without shrinking it. Tabs retain their tool nodes and state while
hidden; only exact tab removal releases its tool. Keyboard tab selection, explicit
new-tab focus handoff, IME guards and adjacent/original-opener focus are preserved.
Ordinary Reader pane motion animates existing content rather than remounting it.
At small tool-container widths, the browser toolbar uses two rows so navigation,
address and explicit adoption remain reachable; touch targets stay44px.

Each browser tab uses an ephemeral Electron WebContentsView partition, sandbox,
context isolation, web security and no Node/preload. Navigation is HTTP(S) only;
trusted app/backend origins and their loopback aliases are blocked. Permissions,
new windows, downloads, JS dialogs and webviews are denied. The renderer supplies
viewport rectangles; main checks their bounds. Closed/inert dialogs do not count
as occlusion. Visible menus/dialogs, Settings, inactive tabs and panel dismissal
hide the native view. Finite layout/translation transitions also synchronize the
native rectangle: ResizeObserver alone cannot observe a position-only change.
Only active finite ancestor transitions/pane animations drive animation frames; unchanged rectangles
are deduplicated and all observers/frames are removed on cleanup. Closing clears
the tab's ephemeral storage.

WebContentsView content is a native sibling, so a DOM opacity animation does not
fade its pixels.1955 verifies pane chrome motion and rectangle following, not
native opacity compositing. See Lunar coverage for the remaining visual boundary.

Add to chat reads at most 24,000 characters of page text through a fixed expression
with a three-second deadline and navigation fence. The result is appended to the
latest draft only after an explicit user action, never sent to the model
implicitly. No arbitrary renderer JavaScript is accepted by this port.

Terminal creation requires an explicit directory selection. The packaged Rust
`wanex-system-service` PTY (`NativeChildSupervisor.startTerminal`) owns a real
interactive shell (POSIX PTY on macOS/Linux, ConPTY + Job Object on Windows),
xterm.js owns parsing/rendering, and its iframe has an opaque
origin, no network or app bridge. Only typed source-window messages cross that
boundary. The parent CSP stays unchanged; xterm's dynamic positioning is permitted
only inside the isolated terminal document. Input is bounded; ordered output uses
an eight-chunk acknowledgement window and async stream backpressure with streaming
UTF-8 decoding. Exit is delivered
after all output acknowledgements. Resizing and reselecting a tab refit the PTY.
The clear action queues xterm.clear after preceding writes; it never sends shell
input or resets the output acknowledgement sequence. The opaque frame follows
the parent's resolved canvas/text/cursor/font in place, retaining its buffer.
An explicit terminal open may retitle its own tab when hidden, but only the
currently visible tab may receive focus after that asynchronous result.

Shell environment forwarding is allowlisted and excludes provider credentials
and Node injection flags. A user's normal shell startup files may
configure their interactive environment. Closing sends supervised termination
to the child process group / Windows Job Object with a 500ms grace period before
forced cleanup. App disposal forces remaining owned shells before shutdown.
This is not a general supervisor for deliberately detached user daemons.

Workbench terminals reuse the verified `wanex-system-service` native artifact;
no separate `node-pty` N-API payload or `terminal/` extraResource is packaged.
xterm/frame assets use the same Vite+ build in development and packages.

Run `pnpm test:desktop` for owner/policy/artifact boundaries, and
`node apps/desktop/acceptance/lunar/browser.mjs` followed by
`node apps/desktop/acceptance/lunar/native.mjs` for a controlled hidden Electron
journey. Native acceptance uses isolated HOME/userData/cwd and loopback fixtures;
no shown/focused windows, native dialogs, real credentials or paid requests.


1956 aligns the Goal card/timeline and Results list/empty states with Lunar.
Goal detail actions own safe local failures and a synchronous request lock; preserve
exact Goal/revision/cancellation audit data, late-result fences and explicit retry.
The empty Goal action changes composition mode only and retains draft/focus.
Never substitute conversation totals for unavailable Goal-level time/steps/tokens.
Results retain immutable delivery checks and exact grouped transaction/conflict
readers. Every file has a return action, including a single result; return restores
the actual list row and scroll position. Detail motion uses +28px and return -28px,
with no duplicate initial child entry. Paper hover/focus follows the same tokens.
See lunar-design-coverage.md1956 for controlled renderer evidence and the remaining
copy/diff/action/terminal/member/project/native-compositing boundaries.
1957 closes the verified text-copy/member/project-surround/real-xterm paths;
see coverage1957 for precise controlled evidence and the remaining boundaries.
