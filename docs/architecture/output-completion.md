# Output policy and incomplete responses

An ended provider request is not necessarily a completed conversation turn. The
Runtime classifies the provider finish before executing tools or settling success.
`length`, content filtering and unknown endings preserve partial content and
reported usage, then follow their own termination path. An empty or reasoning-only
normal stop is an `empty_response`, not a successful answer. Valid text and admitted
resources remain normal answer evidence; no generic LLM task verifier is added.

## Local response transport integrity

Persistent Storage stdout uses the Readable stream's UTF-8 decoder. A pipe data
event is a byte chunk, not a complete character or JSON record. Decoding each
Buffer independently can replace a split multilingual character while leaving
valid JSON, so a committed invocation's completion receipt fails its checkpoint
digest even though later database reads succeed. Each owned child stream keeps
its own incomplete bytes; process replacement never inherits that decoder.

The digest guard remains strict. This repair neither retries an acknowledged
Provider/tool effect nor rewrites a failed historical turn as successful. The
observed 70,463-byte completion receipt reproduces the former failure at 16/32/64
KiB chunk boundaries; deterministic character-boundary tests and an isolated
Runtime/Rust round trip cover the repair. See 1951 in lunar-design-coverage.md for
evidence and the distinction from uncaptured historical OS chunk boundaries.

## Request allowance

`SessionTurnCompletionBinding` freezes explicit caller limits. An absent
`maxOutputTokens` selects automatic policy, replacing the former universal 4096
and context-window/4 limits. The frozen model/route supplies the policy inputs.
The actual prepared allowance contributes to the durable request digest.

- Official HTTPS OpenAI and DeepSeek Chat routes omit the automatic parameter.
  Their service defaults are finite and may still truncate.
- Gemini uses its protocol's optional model default.
- Anthropic Messages requires a limit. Required and unknown compatible routes
  use the declared model output capacity, otherwise a documented 32768 fallback.
  A declared Anthropic thinking budget raises the fallback to leave 8192 answer
  tokens; explicit limits and model capabilities still constrain it.
- Automatic explicit request values fit the remaining locally estimated context.
  Compaction reserves separate headroom (ordinarily up to 8192 and 10% of context),
  raised when an admitted Anthropic thinking budget requires it, rather than the
  full model output capacity. Explicit caller budgets remain explicit.
- Prediction, title, summary and verification budgets retain their separate
  purpose. Child concurrency, depth and total-work limits are unchanged.

The request estimate does not change the dsh-aligned UI context calculation. An
estimate does not prove the remote model has room; provider errors retain their
ordinary error handling. Unknown endpoints can declare model limits through the
existing model descriptor, and API callers can supply explicit per-turn limits.

## Durable termination and continuation

The existing immutable response checkpoint records terminal finish, partial parts
and reported usage, including empty output. Incomplete responses cannot execute
tool calls or admit image resources. A truncated final text part is downgraded to
`partial_answer`; explicit commentary retains its role. Native settlement rejects
incomplete checkpoints as final success. Invocation success only means that one
physical response was durably published.

For automatic output policy, a `length` response can trigger at most two further
calls in the same turn, within its existing steps, budget and cancellation policy.
The allowance derives from that turn's immutable checkpoints. Restart cannot reset
it or replay a recorded provider response. Repeated identical/empty output stops
early. Explicit caller limits, filtering and empty normal stops do not auto-retry.

Continuation reuses accepted messages and tool results with an internal instruction
to finish remaining work. Protocol adapters preserve explicitly known-empty state
where required and omit unsigned thinking that their protocol cannot replay.
This does not claim arbitrary private reasoning can resume verbatim.
Already completed tools are not replayed by Runtime. New model-generated actions
still pass ordinary permission and file-conflict checks; arbitrary external effects
cannot be guaranteed exactly once just by a continuation prompt.

Exhausted truncation settles `failed` with `output_limit`. The Assistant exposes a
distinct `continueTrackedConversationOperation` command. It appends a new linked
turn, preserves history, resolves current policy/authority and uses request
idempotency plus native `expectedTurnId` terminal-head admission. Competing windows,
queued work and stale history cannot silently append to the wrong source. The
internal continuation input is not displayed as a duplicate user bubble.
Continuation and regeneration are independent capabilities. Any settled unfinished
turn, including provider rejection or cancellation, can be continued explicitly;
unresolved recovery evidence never grants either action. Regeneration retains its
history-replacement and side-effect restrictions. A missing durable operation read
cannot authorize either action. These actions do not automatically repair provider
configuration or promise a failed request will succeed.

Lunar shows Continue as primary and Regenerate as secondary. Completed effects
leave Continue available and omit Regenerate without additional explanation. Queued
messages temporarily disable actions without removing them. Historic failure
notices never dispatch against the current head. Pending/error UI belongs to the
exact source operation, and the command boundary independently revalidates it.

Goal execution consumes typed incomplete outcomes without passing partial work to
a success verifier. Plan generation rejects non-stop responses as proposals.
Ordinary plan execution uses the same output policy as other conversation turns.

## Presentation and historical records

Automatic continuation stays in the existing running process/reader. Exhaustion
shows `Unfinished · Output limit reached` / `未完成 · 达到输出上限`, with an always
visible, keyboard-accessible Continue action. Partial answer text stays copyable;
reasoning is never substituted as answer clipboard content. Filtering, empty and
unknown endings have distinct localized feedback.

The shared App projection treats historical `succeeded + length` records as
unfinished. It does not rewrite old records, infer missing usage or execute old
work. Background acceptance uses the real production renderer/main and System
Service with an isolated profile and local provider fixture; it must report zero
shown/focused windows and clean process/credential shutdown. It does not establish
live-provider quality, native clipboard behavior or foreground performance.

Research inputs: dsh preserves partial output and displays a persistent max-token
warning; ZCode bounds automatic continuation. Codex's main Responses path omits
an application output cap and distinguishes incomplete responses from success.
Wanex combines model/route-aware allowance, bounded continuation and an explicit
recovery action instead of treating a larger token constant as a complete fix.


## Invalid tool arguments and explicit Provider recovery

A terminal `tool_calls` response with an ended call whose arguments are invalid
JSON or a non-object checkpoints bounded `rejectedToolCall` evidence (first index,
code, byte count and SHA256). No raw arguments, executable siblings or remote
response/tool replay state are retained in that checkpoint. Independent reasoning
and signed thinking remain durable with their original provider/model scope;
native and transport guards reject call-bound/opaque state and orphaned part
state. Usage and textual content remain durable. The entire batch is rejected before registration or
execution. Incomplete stream lifecycles and mixed image/invalid-tool responses
are not eligible for this argument-correction path. Received transient text-stream
interruptions have a separate retry path described below.

The existing incomplete-response owner asks for corrected JSON at most twice per
turn, within the same step, budget, lease and cancellation limits. The count comes
from persisted checkpoints through restart. Exhaustion settles `invalid_tool_call`
as failure and exposes the existing linked Continue action, preserving completed
operations instead of regenerating the original task.

Correction and output-continuation instructions are reconstructed after their
exact published source messages from immutable invocation checkpoints on every
replay, including after later tool steps and restart. They are runtime context,
not new user bubbles. Compiled/edited-away messages cannot revive instructions.
DeepSeek's required same-model reasoning is passed back for plain text and
reasoning-only responses as well as tool calls, including recorded empty strings.
Forbidden and foreign state is never adopted. A genuinely missing required tool
state still fails closed. Historical rejected receipts which erased all reasoning
state are excluded only from model replay after exact source/checkpoint matching;
their transcript and correction remain, without inventing or rewriting state.
No historical tool or provider invocation is rerun by this projection.

These are shared replay invariants, not DeepSeek branches in the execution loop.
The assembler retains independent state, the native/transport boundaries verify
it, session replay reconstructs runtime instructions, and each adapter alone
serializes its protocol. Anthropic state-only signed thinking establishes an
internal ordered reasoning part without a public text delta; its adapter retains
the signature unchanged only for the configured provider/model and permitted
replay policy. Gemini's part-bound opaque signatures/function IDs retain their
separate protocol path and cannot be treated as independent rejected-call state.

HTTP request rejection has a safe app-owned semantic code and localized UI
feedback. It preserves partial output and completed work without misleading
model/attachment advice or exposing upstream bodies and credentials. It does not
make a400 request automatically retryable. See implementation1972/1973 for the
read-only weather-task diagnosis, complete malformed/corrected/multi-step/restart
regression and boundaries.

Older ambiguous text-only Provider responses require explicit user action. Goal
Resume (or the exact turn cancellation port) can abandon only a missing response
with an ended lease, no unresolved tool execution or published tool call, and no
media operation. The native transaction preserves the ambiguous invocation/cause,
marks the turn failed, records the user action and releases retained budget.
Goals then review the interruption using runtime evidence and admit a new attempt
with prior conversation/results. No fabricated Provider result, automatic startup
replay or inference from English error messages is used. Actual unresolved effects
continue to require tool recovery. Automatic goal pauses use
`execution_recovery_required`, with revision-scoped idempotency keys.

Tool schema rejection carries bounded schema coordinates/required field names,
never input values, and is classified as `invalid_tool_input` rather than denied
permission. Exact text edits keep atomicity and include the zero-based failing
edit index. A mismatching submitted hash is described as a baseline mismatch,
not proof that a user changed the file. Workspace command definitions enumerate
the configured executables; desktop includes curl under the existing network and
filesystem sandbox. Homebrew CA stores are readable under both normal prefixes;
certificate verification and trust-store write restrictions remain enforced.

## Connection interruption and bounded retry

Partial text, reasoning and tool arguments are transient until a complete response
is checkpointed and published. They are not evidence that a local tool executed.
A received retryable network/idle-timeout error on a frozen text-only model route
can end its physical invocation as `interrupted`. Native validation requires exact
lease/turn/invocation identity, observed output, no response checkpoint/publication,
no media operation and no unsettled or unregistered published tool call. It never
reclassifies a crash/open invocation or an old ambiguous record as safely retryable.

New turn bindings allow six physical requests per step: the initial request and
five retries. Explicit and historical bindings keep their admitted bounds. Both
pre-output failures and certified interruptions retry the same prepared request;
the durable digest, invocation numbers and native guards prevent changed prompts,
counter resets or unjournaled dispatch after takeover. Completed operations and
their recorded results stay in history. Incomplete fragments never enter replay
or tool execution. A new model response can still request a new action, which must
pass ordinary tool authorization and conflict checks.

The retry delay uses persisted completion time and deterministic exponential
backoff with jitter (250ms base, 5s cap before jitter); Retry-After is a minimum.
Owned abortable waits retain heartbeat and durable stop handling. A protocol's
premature transport EOF is retryable; malformed wire data or an explicit invalid
terminal is a protocol failure. Authentication failures and user cancellation do
not auto-retry. Image output and genuinely unknown tool effects keep recovery.
Request-idle deadlines remain 120s for text and 300s for image output; this change
does not extend those limits or fabricate unavailable token usage.

The existing process entry displays `Reconnecting 1/5` / `正在重新连接 1/5`, with
the ordinary elapsed timer and Stop control. The transient status carries exact
attempt/sequence identity through both Surface and desktop Client event paths.
Only the interrupted invocation's deltas are removed/fenced; fresh output or
settlement clears the status. No banner or duplicate task is added. Goal execution
remains active during retry and reaches verification only after actual completion.

Exhaustion settles `failed` with `provider_connection_lost`, not a false tool-recovery
state. Ordinary conversations expose the linked Continue action. Restart after an
exhausted invocation settles that failure without dispatching another request.
Historical ambiguous goals still require explicit Resume under existing native
guards; this implementation does not mutate the user's stored goal or widen its
original retry allowance.

Research: Codex's current configuration documents five stream retries and four
request retries. Its Responses implementation reports reconnect progress and
retains completed tool history. Wanex applies its own complete-publication boundary
and durable invocation policy rather than assuming a remote stream can resume at
the same token. Retries can incur additional provider charges.

Goal attempt history projects localized continuation notices only from app-owned
termination codes whose exact turn and termination digest match persisted
`runtime_projection` verification evidence. The read model does not infer status
from English error text or rewrite historical records. Latest attempts appear
first; model-written verification prose remains unchanged. An automatic retry
or linked continuation therefore has a semantic explanation instead of exposing
an internal English instruction as the user's failure message.

## Tool activity after a terminal turn

A model-emitted tool call alone does not establish a running invocation. For
missing Tool journal evidence, the transcript uses a correlated result when
available. Otherwise it renders waiting for an active owner and a static
not-continued or cancelled state for the exact terminal owner. A stale running
record with a terminal owner retains uncertainty as needs attention. Confirmed
outcomes remain intact. This presentation rule is shared by live and historical
transcripts and does not update execution records or replay tools. See
implementation 1991 for the read-only reconstruction and renderer transition.

Unknown failures retain their original recorded message after bounded credential
redaction. Localized categories take precedence over that fallback. Historical
process rows carry the same projected error message and category so reopening or
continuing a later turn does not erase the earlier reason. Never render a raw error
object, stack, provider body, or mutate a historical failure into a success.
