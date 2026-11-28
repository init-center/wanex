export class SystemServiceClientError extends Error {
  readonly code: string

  constructor(message: string, options: { readonly code: string }) {
    super(message)
    this.name = "SystemServiceClientError"
    this.code = options.code
  }
}

export class StorageTransportError extends Error {
  readonly code: string

  constructor(
    message: string,
    options: { readonly code: string; readonly cause?: unknown }
  ) {
    super(
      message,
      options.cause === undefined ? undefined : { cause: options.cause }
    )
    this.name = "StorageTransportError"
    this.code = options.code
  }
}
