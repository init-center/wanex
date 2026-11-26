# Conversation Scroll Ownership

The shared UI hook in `ui/conversation/scroll.ts` owns conversation and group
scroll following. It is renderer state, not execution or persistent Session
authority. Provider consumption, canonical history and recovery remain separate.

## Ownership

Native passive capture listeners observe upward wheel/trackpad, finger movement,
keyboard navigation and the viewport's scrollbar before scroll notifications.
An upward intent immediately detaches the reader, even with zero/one pixel of
movement. Subsequent stream/layout commits consult the synchronous ownership ref;
they cannot use a near-bottom threshold to reclaim it.

Before automatic writes, reconcile unread upward movement against the last
observed offset and the current clamp. Record actual programmatic write offsets.
Their delayed notifications only update geometry. Detached content growth,
settlement/promotion, resize and history-prepend compensation cannot reattach
through bottom proximity or native scroll anchoring.

Jump to latest explicitly resumes. Downward input can resume only at the actual
bottom (1px subpixel tolerance), with matching layout/movement evidence. A
1000ms input-evidence lease bounds stale reattachment when scrollend is absent;
it does not expire manual ownership or delay detachment. Cancellation invalidates
evidence immediately. Scrollend does so only after movement matching the input:
a previous animation may end after fresh input but before its first movement.
Compare actual movement with the input's starting offset, not an observation
updated by an intervening layout callback. Layout-size changes and programmatic
writes also invalidate evidence. There is no timer, polling loop or scroll prevention.

## Input Boundaries

Wheel is intent, not guaranteed movement. Exclude zoom and purely horizontal
input. A dominant horizontal component belongs to a nested horizontal consumer
only while that consumer can actually move; normalize RTL offsets and respect
boundaries. Otherwise preserve the vertical intent, even for a diagonal gesture.
Route vertical gestures to the nearest scroll container that can consume them.
Respect nested overscroll containment. Editable caret
navigation and button Space activation do not take outer ownership. Scope
scrollbar detection to the owning container and clean up window pointer/listener
state on session changes/unmount. Never identify user ownership from isTrusted:
programmatic browser actions may produce trusted events.

## Scrollbar And CSP

Ordinary and group timelines both use `ConversationScrollArea`, which keeps one
native scrolling viewport and one edge-aligned Base UI vertical track. Its Content
component observes content growth/shrinkage to update thumb and overflow geometry.
Do not replace the viewport with a plain div that only borrows its CSS class.
Assistant Host serves `style-src 'self'`; Base UI's style-element injection is
disabled through CSPProvider. Native-scrollbar suppression
must be part of the viewport's external CSS (`scrollbar-width: none` and its
scoped WebKit pseudo-element), not dependent on that injected style tag. Do not
relax CSP or hide scrollbars globally. Nested reasoning/code/review regions
retain their independent overflow and input boundaries.

This changes scrollbar presentation only: the viewport remains natively
scrollable, keeps keyboard focus and its ref, and retains all reader-ownership
listeners. Native scroll anchoring is disabled on the viewport because the shared
hook owns position. Base UI owns thumb geometry, pointer capture and overflow;
CSS reveals the track on its hover/scroll attributes or keyboard focus. There is no second scroll owner,
custom wheel physics, polling or duplicate track.

The ownership observer watches both content and viewport size. On successful
group submission, the still-mounted composer explicitly asks the current timeline
owner to jump to latest. This also handles the native bottom clamp when a wrapped
placeholder becomes a shorter draft and then clears. Failed admission and passive
reply refresh do not reclaim manual reading ownership; unmounted composers cannot
move a different group's viewport.

The shipped-CSS guard is `test/scroll-area.test.tsx`. Run the browser regression
from the repository root with
`node apps/desktop/acceptance/scrollbar/inspect.mjs <existing-evidence-directory>`.
It serves bundled production component styles through the actual Host
`sendHtml`/`sendCss`/`sendJavascript` security headers. Unlike the earlier bare
browser harness, it verifies native suppression under CSP, edge geometry and
hover/wheel/drag in light/dark desktop and narrow viewports, plus reader-held
streaming, nested input, jump, resize, short content and session changes.

`node apps/desktop/acceptance/lunar/team-scroll.mjs <output-directory>` exercises
the full production Client group layout, scrolling above the composer, keyboard
focus, accepted/rejected sends and subscription-delivered replies. Its controlled
Client responses do not constitute live provider evidence.

Keep the existing initial-session positioning and prepend anchor. The near-latest
fallback for unclassified scroll notifications may conservatively detach, but
never resumes ownership. A detached reader sees Jump to latest while content
overflows, including immediately after intent before actual movement.

## Inline Size Boundary

Radix's viewport content wrapper measures intrinsic width with `display: table`.
Nonwrapping Markdown code can widen that wrapper despite the code block's own
overflow, moving a centered message column outside the viewport. The conversation
column owns `contain: inline-size` so descendant intrinsic widths cannot enlarge
the wrapper. Its existing responsive width and automatic block height remain;
long code scrolls horizontally inside its own block. Do not override Radix's
private wrapper, clip the outer conversation, or rewrite valid Markdown.

`test/conversation-width.test.ts` guards the shipped rule and Markdown fidelity.
`apps/desktop/acceptance/conversation-width/inspect.mjs` exercises the actual
timeline under Host CSP: long fenced/indented code, nested fences, user messages,
transient streaming, exact copy, native horizontal input and reader-held updates
at desktop and narrow widths. Installed Desktop acceptance repeats column-bound
checks for long output before and after reload while retaining file/permission
and change-review assertions.

## References And Verification

Local ZCode `timelineScrollAnchor.ts` and `ConversationTimeline.tsx` informed the
ownership/input separation. Wanex does not adopt its virtualizer or48px resume
threshold. Codex desktop implementation was not assumed or reverse engineered.

- [MDN wheel event](https://developer.mozilla.org/en-US/docs/Web/API/Element/wheel_event)
- [MDN scroll event](https://developer.mozilla.org/en-US/docs/Web/API/Element/scroll_event)
- [MDN isTrusted](https://developer.mozilla.org/en-US/docs/Web/API/Event/isTrusted)
- [MDN scrollLeft](https://developer.mozilla.org/en-US/docs/Web/API/Element/scrollLeft)

Hook regressions live in `test/conversation-scroll.test.tsx`; renderer tests
retain existing history/stream/resize assertions. Real browser acceptance races
a synchronous content commit inside the delivered wheel event, before scroll
notification. Do not assume Playwright's wheel command return means the event
was already dispatched. Use real wheel/key/touch/thumb input and actual geometry;
retain original deadlines and do not force scroll actions to pass.
