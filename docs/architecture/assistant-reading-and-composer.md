# Assistant Reading and Composer

The shared Assistant UI preserves the existing App, Host and Runtime owners.
Its implementation route and acceptance records are external implementation
documents 1849 through 1858. The independent HTML prototype is a design baseline,
not a runtime authority or a source of production metrics.

## Navigation and Input

The desktop window bar owns the fixed sidebar toggle. The collapsed desktop
sidebar is a narrow action rail; phones retain the modal drawer. Recent sessions
appear once, followed by calendar-based date groups; empty sections are omitted.
The existing Team conversation owner remains the group implementation.

The composer add menu invokes existing attachment and folder capabilities.
Permission checks and directory grants remain Host-owned. Model search only
filters configured endpoints and does not discover or invoke a Provider.
Workflow and command drafts are session-scoped presentation state, not execution
permission. Reopening a command restores parameters, never a prior authorization.

## Reading and Resources

Markdown uses a React AST with GFM, finite syntax highlighting and bounded
KaTeX MathML. Raw HTML and remote Markdown images are not loaded. Code copying
retains exact source bytes; tables own their horizontal scrolling.

Mermaid loads lazily in a separate asset and runs in an opaque-origin sandbox
with no same-origin permission or network access. Only the fixed diagram document
may be framed. Inline styling is confined to that document; the parent keeps its
strict CSP. Parent messages require the exact frame source, opaque origin and
per-job identity. Frames, listeners, timeouts and image object URLs are released.

Authorized image resources use their natural aspect ratio and one shared viewer.
Saving fetches bounded original bytes through an existing resource delivery,
verifies size and SHA-256, and releases the delivery. It neither captures the
screen nor re-encodes the image. Generation UI uses actual tool state only.

The conversation map navigates loaded user questions through the existing scroll
owner. It does not fetch history or take reading ownership away during streaming.
Unknown side effects keep existing retry restrictions, recovery revision CAS and
duplicate-submission protection. Manual confirmation remains an advanced action;
ordinary stopping does not demand an observation form.

## Truthful Statistics

The top-level process summary separates live activity from recorded outcomes.
Running model, tool and waiting states use their existing leading activity icons.
Settled summaries show the localized outcome and valid durable elapsed time,
with a trailing disclosure arrow only when recorded content exists. The final
process-part type does not choose a completed icon. Missing timing remains absent;
failed, stopped, recovery-required and unknown states never become success.
The same disclosure owner preserves focus, explicit reader choices and nested
details through settlement and locale changes. See external implementation1866
and completion1867 for the scoped browser evidence and full-suite limitations.

The optional operation statistics describe the current logical turn, deduplicated
by physical Provider invocation and filtered by exact durable references. Only
safe numeric categories cross the App-to-Assistant read boundary. Missing reports
remain absent; explicit zero remains zero. No provider metadata or request IDs
are exposed. No new persistence table, polling endpoint or renderer counter exists.

Complete text/tool responses now use the same fenced immutable response checkpoint
as complete image responses. Partial responses and cancellation/publication rules
are unchanged. The native validator still verifies image capability, provenance,
digest and bounds for every resource part.

Input/output/cache categories retain Provider semantics and are not summed into a
billing total. Request duration and average output include waiting. Persistent
TTFT, session-wide totals, normalized cache-hit percentages and a live compiled
context breakdown are not yet implemented and must not be inferred from estimates.
