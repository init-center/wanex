# Skills and MCP in the Assistant

## Ownership

Skills supply instructions; MCP supplies protocol tools and optional read-only
catalog previews. Selecting either for an assistant never grants filesystem,
network or execution permissions. Existing Runtime permission, cancellation,
recovery and non-replay rules continue to govern tool execution.

`@wanex/assistant/skills` is a private application port. Assistant Host owns the
library, imported artifacts, OAuth and secret lifecycle. Workspace remains the
only owner of authorized conversation-folder discovery. Desktop supplies the
user-level shared root to Host explicitly; Runtime never scans the user home. The MCP client package owns
protocol adaptation. Neither Runtime nor storage imports Settings or React.

## Skill library

Settings → Skills groups managed imports and user-level shared packages under
“My skills”, with built-ins separate. Authorized conversation-folder sources stay
in their conversation context. There is no additional Project entity or global
settings scan of every conversation's directories. The assistant editor offers
all enabled skills or exact selected IDs; this selection is an unsaved editor
draft until committed.

A package contains `SKILL.md` with a validated name and description. Metadata is
bounded JSON-compatible annotation data (including nested mappings), not executable
configuration or additional authority. Required fields and allowed-tools retain
their existing validation. Nested metadata is limited to 16 levels and 2048 values;
cycles and non-finite numbers are rejected.

### Managed imports

Preview validates the entire uploaded package before import. Import, replacement,
enable and removal use SQLite Config CAS. Uploads contain at most 128 regular
files, eight directory levels and 2 MiB total; `SKILL.md` is at most 64 KiB. Paths
are relative, unique ignoring case, and cannot contain traversal, hidden segments,
file/directory collisions or symlinks. Artifacts are published exclusively through
a private temporary directory under their content digest. The preview token
expires in ten minutes, with at most eight staged imports.

### Shared user directory

Desktop supplies `~/.agents/skills` as the trusted `userSkillsDirectory` Host
option. Embedded Hosts and Server instances do not read ambient HOME unless their
owner explicitly injects a root. Codex/Claude private directories and plugin caches
are not scanned. Existing import remains available for deliberate copies.

Discovery reads bounded metadata, canonicalizes root package symlinks and removes
aliases to the same directory. Missing roots, broken aliases and invalid metadata
are skipped; other unsafe I/O fails explicitly. Limits are 2048 root entries and
256 valid packages. Shared originals are read-only: the row exposes enable/disable
and details, never removal. Wanex enable preferences persist separately in Config
using canonical identity, source hash and revision CAS, including across process
restarts and subsequent source changes.

Full shared packages have a distinct bounded local-read budget of 16 MiB and 1024
files; the upload budget is unchanged. Internal package symlinks are rejected,
and file reads are bounded and verify canonical paths and stable sizes. This
supports installed skills with reference assets without granting workspace,
network or process capabilities.

### Admission and lifecycle

At admission, enabled shared packages are copied to immutable content-addressed
Host artifacts. The execution snapshot points to these copies, not the live home
directory. Assistant selection filters exact IDs before name collision resolution;
managed packages precede shared packages in automatic selection. Explicit selection
can choose the shared package instead. Name-based activation still has one winner.

Library contents and selection are frozen in a Config generation fenced by current
Config revisions. Recovery and child inheritance read that exact generation.
Replacement, disable, removal or external source edits do not change admitted work.
Old artifacts are retained so admitted activation can finish. Missing historical
evidence never authorizes adding a fresh library to old work. Host owns its cache
and library lifecycle; injected Storage and authorized folder readers are borrowed.
Disposal joins serialized materialization and mutation work.

Conversation-folder Skills continue through Workspace's bounded authorized
`.agents/skills` / `.claude/skills` discovery. Merely linking a folder to a group
or displaying a skill never grants filesystem access.

## MCP management and execution

Settings → Tool servers separates connection management from execution-host
selection. It supports HTTP and local stdio, connection/request timeouts,
write-only header/environment credentials, and explicit reconnect. Editing an
unchanged secret retains its existing slot without exposing its value or ref to
the renderer. A changed connection is committed through the existing credential
coordinator and revision CAS. A failed connection is distinguished from an
unconfirmed mutation.

### Scoped reconnect

A row/detail reconnect sends the exact `serverId` and `expectedRevision` together.
Host rejects stale, missing or disabled targets before connecting. Preparation
opens only the selected server, reusing unchanged peers through reference-owned
connection members. A saved target may advance its own configuration revision;
all peers must still match the active snapshot. A final full configuration read
fences changes during the handshake; failure or unavailable read disposes the
candidate and retains the active generation. The shared stdio execution environment
outlives every member that still owns it, including across successive reconnects.

Admitted old turns and catalog reads retain their old composition until release.
Failed targets never publish merely because a peer is ready. Scoped success clears
only that target's rejected evidence; other failures remain visible. The global
Reconnect all action is separate. UI keeps peer rows, reader/draft/focus and exact
target identity through pending/failure/explicit retry. No tool call is replayed
by a reconnect.
Narrow containers put status/retry on a second line so names, switches and menus
retain their geometry through pending. Retry keeps its label; the existing status
alone announces Connecting with neutral colour. Names truncate on one line and
touch controls retain44px targets.

### Connection configuration

The editor offers Form and JSON views of the same normalized configuration.
Ordinary setup chooses a local command or a remote URL. Advanced settings expose
HTTP transport (automatic, Streamable HTTP, legacy SSE), protocol negotiation
(automatic, legacy, pinned `2026-07-28`) and timeouts. Actual negotiated transport
and protocol appear in the connection detail. HTTP+SSE is a legacy transport;
Streamable HTTP's streaming SSE response is not a separate connection type.

The client uses official `@modelcontextprotocol/client` 2.4.0 for modern
`server/discover` and per-request metadata, and legacy `initialize` negotiation.
Server-side integration continues to use the existing SDK. Automatic remote
transport falls back to HTTP+SSE only after an unstructured POST 400/404/405;
authentication, network, deadline, 5xx and structured protocol errors never trigger
that fallback. Explicit transport and protocol choices do not silently downgrade.
All attempts share one connection deadline. Local processes stay under the
existing durable supervisor. If a legacy process closes during its probe,
cleanup must complete before a fresh legacy process starts. Ignored probes use
the same process: SDK 2.4 separates probe and session request IDs, so late replies
cannot collide with the handshake. Tool calls are never replayed
by SDK header-correction retries: the admitted tool definition is supplied to
every call.

JSON accepts `mcpServers`, a named server map, a single connection, and OpenCode's
`mcp` wrapper with local/remote forms. It is a configuration editor, not an
arbitrary application-config importer. Unsupported fields are reported per server
instead of silently discarded. Limits are 32 servers and 256 KiB; command arguments
are exact arrays, including spaces, empty strings and line breaks, with no shell
splitting. Form arguments use separate rows. Preview never connects or stages a
credential. The explicit save action commits selected valid entries sequentially;
partial successes remain marked and are excluded from retries. Existing names
require editing the existing connection, with revision CAS, rather than implicit
replacement.

Saved header/environment values are write-only. JSON uses `{ "keep": true }`
only for exact saved slots of the edited connection; imported marker references
cannot access another connection's credentials. Empty strings are explicit values,
not a request to reuse a secret. New nonempty values still use the credential
coordinator. Form transport/authentication switches preserve inactive drafts while
only the selected configuration is saved. Blank local working directories resolve
to private Host-owned `mcp-workdirs/<serverId>` folders; launch cwd is never inherited.
This editor remains scoped to the current Host; project-scoped MCP is not added.

Failures expose bounded semantic categories (authentication, access, endpoint,
protocol, deadline or managed-process startup), never raw upstream bodies/stderr.
Protocol/transport preferences are part of immutable execution binding evidence.

The assistant editor can use all enabled servers, select a subset, or select
none. This narrows the admitted tool catalog; it does not create a second
permission system. Runtime binding evidence identifies the owning MCP generation.
Retired generations remain alive while admitted executions and catalog reads use
them. Disposal joins reads and closes owned clients. No MCP tool in a frozen
binding means no MCP capability may be inferred from a later live generation.

Actual tools, resources and prompts are read from advertised protocol
capabilities. Catalogs have at most 16 pages, 256 entries and 512 KiB per directory;
repeated cursors fail. HTTP protocol responses are bounded to 2 MiB before SDK
JSON decoding; SSE is streamed with a separate 2 MiB bound for each event. Redirects
are rejected. Prompt arguments and resource URIs must match the current catalog.
Read-only textual previews are capped at 131,072 characters. Images/binary
resources, resource templates and subscriptions are not rendered by this preview.

Resource previews do not enter conversation context. A prompt becomes a draft
only after the user chooses “Use as draft”; it appends to the existing question,
retains a group's target and clears its previous admission key. It never sends a
message or invokes a model. Truncated previews cannot be adopted as complete drafts.

## Browser authentication

Browser sign-in is an explicit action for an enabled HTTP OAuth connection.
The MCP SDK handles authorization code + PKCE. Each attempt has a random state,
a single-use loopback callback, a five-minute timeout and an owned abort lifecycle.
Callbacks validate method, Host, path, state and code. Background clients may
refresh saved tokens but cannot open an authorization browser.

Client information and tokens are stored only through the existing OS SecretStore;
SQLite contains only owned references. Transport identity, rather than a cosmetic
label edit, determines the credential slot. Changed transport/deleted servers
retire credentials. Cancellation and configuration changes fence token persistence;
a cancelled reauthentication cannot overwrite a previously saved credential.
Only HTTPS and loopback HTTP auth URLs are accepted; redirects and oversized OAuth
responses are rejected. Closing the Host joins callbacks, fetches and secret writes.

## Acceptance

Focused production tests cover import validation/CAS/persistence, tampered
symlinks, exact project admission and actual Skill activation, selected/empty MCP
execution, saved credential retention, OAuth callback/PKCE/restart refresh/cancel,
and streamed response limits. UI tests cover draft guards, bilingual edits,
preview-not-send and group admission identity. The controlled Electron proof is
`scripts/prove-skills-mcp-desktop.mjs`; its local servers require no paid API.
Final gate evidence belongs in implementation record 1899, not in historical
acceptance counts from earlier phases.

### Configuration editor verification (1902)

The configuration update passes 29 MCP tests, 755 UI tests, 650 Host tests in a
serial full run, and a subsequent 29-test Host MCP regression after adopting SDK
2.4's probe-ID isolation. Type checks and root lint pass. The background
development Electron driver covers automatic legacy HTTP, pinned modern HTTP,
explicit SSE, managed stdio with exact arguments/default cwd, bulk JSON preview
and import, single JSON-to-form conversion, write-only credential editing and
safe access-denied diagnostics. Its 67 screenshots cover three widths, light/dark,
English/Chinese, touch targets and forced colors. There are zero model requests,
Renderer errors, shown/focused windows or owned processes after shutdown. This is
development functional acceptance; no installed/native/performance gate is claimed.

Initial failures remain in `target/1902-*` logs. Obsolete UI selectors/status
expectations were updated to assert the new contracts. A parallel Host run had
timing failures; all original deadlines pass in the full serial run. Visual review
also caught screenshots preceding preference synchronization; the driver now
reloads persisted preferences and asserts actual rendered locale/theme before
capture. Final evidence is `1902-ui-tests-final.log`, `1902-host-tests-final.log`,
`1902-host-mcp-final.log`, `1902-mcp-tests.log` and
`1902-desktop-proof-final.log` under `target/`.

Production dependency audit reports no known vulnerabilities after updating the
MCP client. The complete audit still reports two existing development-tool
advisories in `glob`/`minimatch` through Electron packaging/API extraction; this
change does not suppress them or claim a clean complete dependency audit.

## Explicit selection in chat

The composer reads a Host-filtered catalog for the intended assistant and its
session. Selecting a skill edits the draft. Sending carries its ID and
instruction digest. A group message additionally names the participant. Host
checks that recipient before routing and loads the exact source from that
member's admitted catalog. Folder instructions use the workspace's authorized
reader. The existing immutable turn context retains the instructions for
execution and recovery. An ordinary follow-up starts with its own selection.
