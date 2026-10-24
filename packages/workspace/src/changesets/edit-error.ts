export class WorkspaceEditInputError extends Error {
  constructor(
    readonly code: "unsupported_attributes" | "invalid_input" | "missing_basis" | "stale_version" | "missing_file" | "no_match" | "ambiguous_match" | "overlapping_edits" | "materialized_limit",
    readonly path: string,
    message: string,
    options?: ErrorOptions
  ) {
    super(message, options)
    this.name = "WorkspaceEditInputError"
  }
}
