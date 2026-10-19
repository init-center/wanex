# Rust System Service Modules

The native service owns SQLite persistence, transactional state transitions and
bounded native helpers. Rust modules are internal ownership boundaries within
the existing `wanex-system-service` crate, not new services or public packages.

## Ownership

- `lib.rs` composes `SystemService` and the public Rust types. `models.rs`
  re-exports domain-owned records and commands from `models/`; serde attributes,
  types and wire names are part of the existing contract.
- `rows/` owns domain-specific SQL row decoding. Column order must match the
  caller's SELECT projection. The private JSON decoder is shared only inside
  this module tree; it is not a new generic repository abstraction.
- `sessions/` owns session lifecycle, input admission, immutable execution
  binding validation and reads. Input admission is not Provider-visible history.
- `turns/` owns attempts, settlement, cancellation and durable recovery.
  `run_control.rs` and `turn_queue.rs` remain the existing control/queue owners.
- `tools/` owns logical tool execution, physical attempts, approval, recovery
  and deferred coordination. Identity and validation modules support these
  transitions without selecting new permissions or retry policies.
- `rpc/` separates request/response transport, protocol validation, wire
  projection and domain handlers. Generated schema commands remain the sole
  wire contract; handlers delegate to the existing `SystemService` methods.
- `objective/` separates lifecycle, budget-bound attempt admission, verified
  review and cancellation. Repository and validation support the same atomic
  transitions; state-command identity is validation-owned, not an operation
  owner's exported implementation detail.
- `plan/` separates proposal lifecycle, approved execution, queries and exact
  source-head authority. Common state predicates never depend on lifecycle.
- `media_generation/` separates admission, Provider polling, settlement and
  linked conversation settlement. Frozen binding/provenance and shared lease
  predicates keep original deferred-tool and scheduler fences.
- `resources/` separates content/immutable byte ownership, catalog, tickets and
  provenance. Existing image helpers retain their implementation and location;
  provenance uses their existing normalization evidence, not a second policy.
- `delegation/` separates graph/node lifecycle, dependency topology and atomic
  job materialization. Team consumers use the existing explicit helper facade.
- `plugin/` separates manifest, installation/activation and execution trust.
  `connector/` separates registration, credentials/revocation, owned sessions
  and capability authorization; these sessions are not conversation sessions.
- `channel/` separates binding, inbound ledger, delivery acknowledgement and
  typed target projection. Projection parsers remain local to their operation,
  with its exact admission and idempotency checks.
- `team/` and `workspace/task` / `workspace/transaction` retain their existing
  domain decomposition. Other domain modules should be organized when their
  responsibilities diverge, not solely when they reach a numeric size.

`workspace_child.rs` intentionally retains the supervised-process lifecycle.
Child ownership, stream pumping, bounded output, terminal evidence and cleanup
must be reasoned about together. Its existing Unix process-group and test child
modules already isolate independent concerns. A long coherent supervisor is not
by itself a reason to spread RAII ownership across more modules.

## Transactions And Visibility

The public operation owns its Connection and Transaction. Internal `_tx` helpers
borrow that transaction, preserve ordering and do not commit independently.
Splitting a file never justifies splitting an atomic state transition, adding a
second lease, or replacing a direct native call with RPC.

Keep helpers private by default. Use parent visibility for sibling coordination
and crate visibility only for existing cross-domain consumers. Module facades
provide one implementation and explicit imports; they are not compatibility
forwarders. Avoid parent wildcard imports and cross-domain catch-all utilities.

Preserve all admitted identity, permission, revision, lease and idempotency
comparisons. Recovery must reuse frozen evidence, including absent display
metadata, and cannot replay ambiguous non-idempotent effects. Module movement
does not change SQL, schema version, environment authority or retry semantics.

## Tests And Generated Code

`tests/system_service.rs` declares domain modules under `tests/system_service/`
and the existing queue contract. They compile into the same integration-test
binary. Shared fixtures have explicit imports and limited visibility; test
membership, assertions and timeouts must survive movement unchanged.

Do not manually split `src/generated/storage_rpc.rs`. Its source is
`schemas/storage-rpc/storage-rpc.schema.json`; regenerate with the existing
generator and use the schema-generation check. Generated volume is not the
same maintenance signal as handwritten behavior.

Review cohesion, dependency direction and transaction boundaries rather than
enforcing file-length thresholds. For restructuring, first capture the current
sources, compare Rust syntax-tree definitions and bodies after movement, then
run native tests, formatting, strict Clippy, affected consumers and the complete
verification workflow. Syntax-tree equivalence complements tests; neither is
a proof of all runtime correctness.
