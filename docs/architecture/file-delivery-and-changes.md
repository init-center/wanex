# File delivery and workspace change observation

A user-requested document must be usable even when a script, command or external editor wrote it. Delivery and change review are separate capabilities.

## Delivery

`workspace_present_files` accepts one to eight existing file references, each with a path and optional root/grant and expected SHA-256. The Host resolves the canonical authorized file, reads bounded coherent bytes, validates the selection before publishing, and uses the Runtime's existing ToolResourceOutputPort. Each returned resource has tool-execution provenance and an immutable content digest. The model does not resend file contents.

The current limit is 4 MiB per file and 16 MiB per selection. Empty files are rejected because the existing Resource protocol requires positive size. Existing text preview supports UTF-8 plain text, Markdown, CSV, JSON, diff and HTML source up to 256 KiB; other resource kinds retain their existing preview capabilities. HTML is escaped text in the reader, and its HTTP delivery uses `text/plain; charset=utf-8` with the original media type retained in resource evidence. It never executes markup or scripts. This change does not introduce a universal binary-document viewer or a native save dialog.

The resource is a delivered conversation artifact, not a live filesystem handle. Source modification or source-directory revocation cannot silently replace its bytes. Access to delivery still requires the existing exact Session/resource/hash grant. Nothing in a card grants fresh disk access, reruns a tool or executes HTML. Files are presented explicitly; extensions and transcript path text do not automatically promote a file to a deliverable.

## Observation

The Workspace package owns bounded inventory and comparison. The Host owns capture timing, authority, durable references and projection. At executing-turn startup writable admitted roots are captured; a newly approved root is captured before its first mutation/command. Completion runs after the Runtime joins tool work, including failure and cancellation. Recovery reuses the original Turn baseline. Execution-attempt identity and Config CAS prevent stale completion from replacing a newer attempt's records.

A normal Git root uses read-only `ls-files --cached --others --exclude-standard -z`, pinned to the admitted root and its `.git` directory. It never stages, commits, checks out, applies filters or changes the user's index. A `.git` file (linked worktree) uses directory inventory so Git metadata outside the root is not followed. A non-Git task directory never discovers a parent repository. Git metadata and symlinks are not traversed. `.wanex/locks`, the task ownership marker and dependency/cache directories are excluded; user configuration such as `.wanex/task-profile.json` is retained.

Inventories hash at most 4096 entries, 2 MiB per file and 32 MiB total within a three-second cooperative budget per root. Path data is bounded to 256 KiB. Text evidence is capped at 64 KiB per file and 1 MiB per inventory. Large, unstable, unreadable or omitted files make the evidence partial. Unknown before/after state cannot be reported as a proven creation or deletion. These are observation limits, not command restrictions or output-token limits.

The before and after inventories are immutable system Resources. SQLite-backed CoreStore Config CAS retains exact subject/generation/root identity, resource references and a bounded path-only summary. No JSON side database or new storage RPC is introduced. Read models recheck the current generation, permissions, tool coordinates and any scoped grant. Routine summaries do not reread inventory bytes; file text is returned only by an explicit bounded detail read.

A difference means the file changed between observations. It does not prove the assistant was the sole writer; concurrent user/agent edits are possible. Existing dirty Git files are compared to their actual pre-turn content, not HEAD. Unchanged dirty/untracked files are therefore not attributed to the new turn.

## UI and undo

The response ends with named file cards for explicit deliverables. The complete card opens the existing reader. A compact changed-files entry opens net file differences; scripts and intermediate data remain here. Exact edit transactions and their undo controls are a secondary Edit history disclosure. The narrow reader restores keyboard focus to its opener after the conversation stops being inert.

Observed changes have no undo action and their references are rejected by transaction mutation routes. Existing exact file transactions retain their current expected-version/conflict checks. Observation is never a prerequisite for delivery or a claim that command/network effects can be rolled back. Historical turns without observation evidence are not backfilled.

## Acceptance

Production Host tests cover command-created Markdown delivery, immutable restart reads, invalid mixed selections, failed and cancelled commands, preexisting dirty/untracked files, untouched Git index, authority revocation and rejection of observed undo. Workspace tests cover enumeration, bounds and ignored/internal files. UI tests cover named cards, exact resource-version navigation, history disclosure and focus restoration. `apps/desktop/acceptance/file-delivery/inspect.mjs` runs the actual built Desktop with an isolated profile and a local fixture, captures light/dark/narrow screenshots, verifies reader and restart behavior, and asserts zero shown/focused windows, native effects and surviving owned processes.
