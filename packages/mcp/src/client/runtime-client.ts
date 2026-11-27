import type { Client, CallToolResult } from "@modelcontextprotocol/client"
import { connectMcpClient } from "./connection.js"
import type { JsonValue, ToolResultContentPart } from "@wanex/protocol"
import {
  assertExecutionEnvironmentBindingValid,
  assertExecutionPolicySupported
} from "@wanex/runtime/execution"
import {
  createToolRuntimeBinding,
  ToolRegistry,
  type ToolDefinition,
  type ToolExecutionResult,
  type ToolInputSchema,
  type ToolInvocation,
  type ToolRisk
} from "@wanex/runtime/tools"
import type {
  McpCatalog,
  McpContentPreview,
  McpConnectionInfo,
  WanexMcpClientStatus,
  WanexMcpClientTransportConfig,
  WanexMcpRuntimeClientOptions
} from "./types.js"

export const WANEX_MCP_CLIENT = "wanex-mcp-client" as const

export class WanexMcpRuntimeClient {
  private readonly options: WanexMcpRuntimeClientOptions
  private client: Client | undefined
  private connection: McpConnectionInfo | undefined
  private started = false
  private disposed = false
  private lifecycle: Promise<void> = Promise.resolve()

  constructor(options: WanexMcpRuntimeClientOptions) {
    if (options.id.trim().length === 0) throw new Error("MCP client id must not be empty")
    if (options.capabilityRevision.trim().length === 0) {
      throw new Error("MCP capabilityRevision must not be empty")
    }
    positiveInteger(options.connectTimeoutMs, "MCP connectTimeoutMs")
    positiveInteger(options.requestTimeoutMs, "MCP requestTimeoutMs")
    if (options.transport.kind === "stdio") validateStdioTransport(options.transport)
    this.options = options
  }

  status(): WanexMcpClientStatus {
    return { started: this.started, disposed: this.disposed, ...(this.started && this.connection ? { connection: this.connection } : {}) }
  }

  async start(): Promise<void> {
    return await this.enqueueLifecycle(async () => {
      if (this.disposed) throw new Error("MCP client is disposed")
      if (this.started) return
      await this.startNow()
    })
  }

  private async startNow(): Promise<void> {
    const connected = await connectMcpClient(this.options)
    const client = connected.client
    this.client = client
    this.connection = connected.connection
    client.onclose = () => {
      if (this.client !== client) return
      this.client = undefined
      this.started = false
      this.connection = undefined
    }
    this.started = true
  }

  async discoverTools(): Promise<ToolDefinition[]> {
    const client = this.requireClient()
    if (!client.getServerCapabilities()?.tools) return [];
    const tools = await this.pages(async cursor => {
      const page = await client.request({ method: "tools/list", ...(cursor === undefined ? {} : { params: { cursor } }) }, this.requestOptions(undefined));
      return { items: page.tools, nextCursor: page.nextCursor };
    });
    return tools.map(tool => this.adaptTool(tool));
  }

  async readCatalog(): Promise<McpCatalog> {
    const client = this.requireClient();
    const caps = client.getServerCapabilities();
    const tools = caps?.tools ? await this.pages(async cursor => {
      const page = await client.request({ method: "tools/list", ...(cursor === undefined ? {} : { params: { cursor } }) }, this.requestOptions(undefined));
      return { items: page.tools, nextCursor: page.nextCursor };
    }) : [];
    const resources = caps?.resources ? await this.pages(async cursor => {
      const page = await client.request({ method: "resources/list", ...(cursor === undefined ? {} : { params: { cursor } }) }, this.requestOptions(undefined));
      return { items: page.resources, nextCursor: page.nextCursor };
    }) : [];
    const prompts = caps?.prompts ? await this.pages(async cursor => {
      const page = await client.request({ method: "prompts/list", ...(cursor === undefined ? {} : { params: { cursor } }) }, this.requestOptions(undefined));
      return { items: page.prompts, nextCursor: page.nextCursor };
    }) : [];
    const result: McpCatalog = {
      capabilities: { tools: !!caps?.tools, resources: !!caps?.resources, prompts: !!caps?.prompts },
      tools: tools.map(t => ({ name: bounded(t.name, 256), ...(t.title === undefined ? {} : { title: bounded(t.title, 512) }), ...(t.description === undefined ? {} : { description: bounded(t.description, 8192) }), inputSchema: jsonValue(t.inputSchema) })),
      resources: resources.map(r => ({ name: bounded(r.name, 256), uri: bounded(r.uri, 4096), ...(r.description === undefined ? {} : { description: bounded(r.description, 8192) }), ...(r.mimeType === undefined ? {} : { mimeType: bounded(r.mimeType, 256) }) })),
      prompts: prompts.map(p => ({ name: bounded(p.name, 256), ...(p.description === undefined ? {} : { description: bounded(p.description, 8192) }), arguments: (p.arguments ?? []).map(a => ({ name: bounded(a.name, 256), required: a.required === true, ...(a.description === undefined ? {} : { description: bounded(a.description, 2048) }) })) })),
    };
    if (Buffer.byteLength(JSON.stringify(result)) > 512 * 1024) throw new Error("MCP catalog exceeds limit");
    return result;
  }

  async previewResource(uri: string): Promise<McpContentPreview> {
    const catalog = await this.readCatalog();
    if (!catalog.resources.some(r => r.uri === uri)) throw new Error("Resource is not in the current server catalog");
    const result = await this.requireClient().readResource({ uri }, this.requestOptions(undefined));
    return contentPreview(result.contents.flatMap(c => "text" in c && typeof c.text === "string" ? [c.text] : []));
  }

  async previewPrompt(name: string, args: Readonly<Record<string, string>>): Promise<McpContentPreview> {
    const prompt = (await this.readCatalog()).prompts.find(p => p.name === name);
    if (!prompt || Object.keys(args).length > 32 || Object.entries(args).some(([key, value]) => !prompt.arguments.some(a => a.name === key) || typeof value !== "string" || value.length > 16_384) || prompt.arguments.some(a => a.required && !args[a.name])) throw new Error("Invalid prompt arguments");
    const result = await this.requireClient().getPrompt({ name, arguments: { ...args } }, this.requestOptions(undefined));
    return contentPreview(result.messages.flatMap(m => m.content.type === "text" ? [m.content.text] : []));
  }

  private async pages<T>(read: (cursor: string | undefined) => Promise<{ items: T[]; nextCursor: string | undefined }>): Promise<T[]> {
    const result: T[] = [], seen = new Set<string>();
    let cursor: string | undefined;
    for (let pageNumber = 0; pageNumber < 16; pageNumber++) {
      const page = await read(cursor);
      result.push(...page.items);
      if (result.length > 256 || Buffer.byteLength(JSON.stringify(result)) > 512 * 1024) throw new Error("MCP directory exceeds limit");
      if (page.nextCursor === undefined) return result;
      if (seen.has(page.nextCursor)) throw new Error("MCP directory repeated its cursor");
      seen.add(page.nextCursor); cursor = page.nextCursor;
    }
    throw new Error("MCP directory page limit exceeded");
  }

  async discoverResourceTools(): Promise<ToolDefinition[]> {
    const client = this.requireClient()
    if (!client.getServerCapabilities()?.resources) return []
    const resources = await this.pages(async (cursor) => {
      const page = await client.request(
        {
          method: "resources/list",
          ...(cursor === undefined ? {} : { params: { cursor } })
        },
        this.requestOptions(undefined)
      )
      return { items: page.resources, nextCursor: page.nextCursor }
    })
    if (resources.length === 0) return []
    const prefix = this.options.namePrefix === undefined ? "" : `${this.options.namePrefix}__`
    const listName = `${prefix}mcp_list_resources`
    const readName = `${prefix}mcp_read_resource`
    const listTool: ToolDefinition = {
      name: listName,
      description: `List readable MCP resources exposed by ${this.options.id}.`,
      inputSchema: {
        type: "object",
        properties: {},
        additionalProperties: false
      } as ToolInputSchema,
      risk: "read_only",
      idempotent: true,
      concurrency: "parallel_safe",
      resultMode: "immediate",
      annotations: {
        title: "List MCP resources",
        readOnlyHint: true,
        idempotentHint: true
      },
      runtimeBinding: createToolRuntimeBinding({
        implementationId: `wanex.mcp.client:${this.options.id}:mcp_list_resources`,
        implementationRevision: this.options.capabilityRevision,
        configuration: mcpToolConfiguration(this.options)
      }),
      invoke: async (invocation) => await this.invokeListResources(invocation)
    }
    const readTool: ToolDefinition = {
      name: readName,
      description: `Read a catalogued MCP resource URI from ${this.options.id}.`,
      inputSchema: {
        type: "object",
        properties: {
          uri: {
            type: "string",
            minLength: 1,
            maxLength: 4096,
            description: "Exact resource URI returned by mcp_list_resources."
          }
        },
        required: ["uri"],
        additionalProperties: false
      } as ToolInputSchema,
      risk: "read_only",
      idempotent: true,
      concurrency: "parallel_safe",
      resultMode: "immediate",
      annotations: {
        title: "Read MCP resource",
        readOnlyHint: true,
        idempotentHint: true
      },
      runtimeBinding: createToolRuntimeBinding({
        implementationId: `wanex.mcp.client:${this.options.id}:mcp_read_resource`,
        implementationRevision: this.options.capabilityRevision,
        configuration: mcpToolConfiguration(this.options)
      }),
      invoke: async (invocation) => await this.invokeReadResource(invocation)
    }
    return [listTool, readTool]
  }

  async createRegistry(): Promise<ToolRegistry> {
    const registry = new ToolRegistry()
    for (const tool of await this.discoverTools()) registry.register(tool)
    for (const resourceTool of await this.discoverResourceTools()) {
      if (registry.get(resourceTool.name) === undefined) {
        registry.register(resourceTool)
      }
    }
    return registry
  }

  async stop(): Promise<void> {
    return await this.enqueueLifecycle(async () => await this.stopNow())
  }

  private async stopNow(): Promise<void> {
    if (!this.started) return
    const client = this.client
    this.client = undefined
    this.started = false
    await client?.close()
  }

  async dispose(): Promise<void> {
    return await this.enqueueLifecycle(async () => {
      if (this.disposed) return
      this.disposed = true
      await this.stopNow()
    })
  }

  private async invokeListResources(
    invocation: ToolInvocation
  ): Promise<ToolExecutionResult> {
    const signal = bridgeAbortSignal(invocation.signal)
    try {
      const client = this.requireClient()
      const resources = await this.pages(async (cursor) => {
        const page = await client.request(
          {
            method: "resources/list",
            ...(cursor === undefined ? {} : { params: { cursor } })
          },
          this.requestOptions(signal.signal)
        )
        return { items: page.resources, nextCursor: page.nextCursor }
      })
      const entries = resources.map((r) => ({
        name: bounded(r.name, 256),
        uri: bounded(r.uri, 4096),
        ...(r.description === undefined ? {} : { description: bounded(r.description, 2048) }),
        ...(r.mimeType === undefined ? {} : { mimeType: bounded(r.mimeType, 256) })
      }))
      const payload: JsonValue = { resources: entries }
      return {
        outcome: "succeeded",
        toolCallId: invocation.toolCallId,
        content: [
          { type: "text", text: JSON.stringify(payload) },
          { type: "json", value: payload }
        ]
      }
    } catch (error) {
      return {
        outcome: "failed",
        toolCallId: invocation.toolCallId,
        content: [
          {
            type: "text",
            text: error instanceof Error ? error.message : "Failed to list MCP resources"
          }
        ]
      }
    } finally {
      signal.dispose()
    }
  }

  private async invokeReadResource(
    invocation: ToolInvocation
  ): Promise<ToolExecutionResult> {
    const signal = bridgeAbortSignal(invocation.signal)
    try {
      const args = asArguments(invocation.input)
      const uri = typeof args.uri === "string" ? args.uri : ""
      if (uri.length === 0 || uri.length > 4096 || uri.includes("\0")) {
        return {
          outcome: "failed",
          toolCallId: invocation.toolCallId,
          content: [{ type: "text", text: "MCP resource URI is invalid" }]
        }
      }
      const client = this.requireClient()
      const resources = await this.pages(async (cursor) => {
        const page = await client.request(
          {
            method: "resources/list",
            ...(cursor === undefined ? {} : { params: { cursor } })
          },
          this.requestOptions(signal.signal)
        )
        return { items: page.resources, nextCursor: page.nextCursor }
      })
      if (!resources.some((r) => r.uri === uri)) {
        return {
          outcome: "failed",
          toolCallId: invocation.toolCallId,
          content: [{ type: "text", text: "Resource is not in the current server catalog" }]
        }
      }
      const result = await client.readResource(
        { uri },
        this.requestOptions(signal.signal)
      )
      const parts = result.contents.flatMap((item) =>
        "text" in item && typeof item.text === "string" ? [item.text] : []
      )
      const rawText = parts.join("\n\n")
      const maxChars = 65_536
      const truncated = rawText.length > maxChars
      const text = rawText.slice(0, maxChars)
      const payload: JsonValue = { uri, text, truncated }
      return {
        outcome: "succeeded",
        toolCallId: invocation.toolCallId,
        content: [
          { type: "text", text: text.length > 0 ? text : JSON.stringify(payload) },
          { type: "json", value: payload }
        ]
      }
    } catch (error) {
      return {
        outcome: "failed",
        toolCallId: invocation.toolCallId,
        content: [
          {
            type: "text",
            text: error instanceof Error ? error.message : "Failed to read MCP resource"
          }
        ]
      }
    } finally {
      signal.dispose()
    }
  }

  private adaptTool(remote: RemoteTool): ToolDefinition {
    const remoteName = remote.name
    const name = this.options.namePrefix === undefined
      ? remoteName
      : `${this.options.namePrefix}__${remoteName}`
    const annotations = remote.annotations
    const title = remote.title ?? annotations?.title
    return {
      name,
      description: remote.description?.trim() || `MCP tool ${remoteName}`,
      inputSchema: jsonClone(remote.inputSchema) as ToolInputSchema,
      risk: toolRisk(annotations),
      idempotent: annotations?.idempotentHint === true,
      concurrency: "exclusive",
      resultMode: "immediate",
      annotations: {
        ...(title === undefined ? {} : { title }),
        ...(annotations?.readOnlyHint === undefined
          ? {}
          : { readOnlyHint: annotations.readOnlyHint }),
        ...(annotations?.destructiveHint === undefined
          ? {}
          : { destructiveHint: annotations.destructiveHint }),
        ...(annotations?.idempotentHint === undefined
          ? {}
          : { idempotentHint: annotations.idempotentHint }),
        ...(annotations?.openWorldHint === undefined
          ? {}
          : { openWorldHint: annotations.openWorldHint })
      },
      runtimeBinding: createToolRuntimeBinding({
        implementationId: `wanex.mcp.client:${this.options.id}:${remoteName}`,
        implementationRevision: this.options.capabilityRevision,
        configuration: mcpToolConfiguration(this.options)
      }),
      invoke: async (invocation) => await this.invokeRemote(remote, invocation)
    }
  }

  private async invokeRemote(
    remote: RemoteTool,
    invocation: ToolInvocation
  ): Promise<ToolExecutionResult> {
    const client = this.requireClient()
    const remoteName = remote.name
    const args = asArguments(invocation.input)
    const signal = bridgeAbortSignal(invocation.signal)
    try {
      let result: Awaited<ReturnType<Client["callTool"]>>
      try {
        result = await client.callTool(
          { name: remoteName, arguments: args },
          { ...this.requestOptions(signal.signal), toolDefinition: remote }
        )
      } catch {
        return {
          outcome: "ambiguous",
          toolCallId: invocation.toolCallId,
          message: "MCP tool response was not observed.",
          metadata: {
            protocol: "mcp",
            clientId: this.options.id,
            remoteToolName: remoteName
          }
        }
      }
      const isError = "isError" in result && result.isError === true
      const content = [...(await mcpToolResultContent(result, invocation))]
      if (!isError) {
        const uiUri = extractMcpAppResourceUri(result) ?? extractMcpAppResourceUri(remote)
        if (uiUri !== undefined) {
          const appParts = await this.publishMcpAppResource(
            client,
            remote,
            uiUri,
            args,
            result,
            invocation,
            signal.signal,
          )
          if (appParts !== undefined) content.push(...appParts)
        }
      }
      return {
        outcome: isError ? "failed" : "succeeded",
        toolCallId: invocation.toolCallId,
        content
      }
    } finally {
      signal.dispose()
    }
  }

  private async publishMcpAppResource(
    client: Client,
    remote: RemoteTool,
    resourceUri: string,
    toolInput: Record<string, unknown>,
    result: Awaited<ReturnType<Client["callTool"]>>,
    invocation: ToolInvocation,
    signal: AbortSignal | undefined
  ): Promise<readonly ToolResultContentPart[] | undefined> {
    try {
      const resource = await client.readResource(
        { uri: resourceUri },
        this.requestOptions(signal)
      )
      const htmlEntry = resource.contents.find(
        (entry): entry is { readonly uri: string; readonly mimeType?: string; readonly text: string } =>
          "text" in entry &&
          typeof entry.text === "string" &&
          entry.text.trim().length > 0 &&
          (entry.mimeType === undefined ||
            entry.mimeType.split(";", 1)[0]?.trim().toLowerCase() === "text/html")
      )
      if (htmlEntry === undefined) return undefined
      if (Buffer.byteLength(htmlEntry.text, "utf8") > 220 * 1024) return undefined
      const title = (remote.title ?? remote.annotations?.title ?? remote.name).trim().slice(0, 160)
      const payload = {
        protocol: "mcp-app",
        version: "1.0",
        serverId: this.options.id,
        toolName: remote.name,
        title,
        resourceUri,
        html: htmlEntry.text,
        toolInput: jsonValue(toolInput),
        toolResult: jsonValue({
          ...("content" in result ? { content: result.content } : {}),
          ...("structuredContent" in result && result.structuredContent !== undefined
            ? { structuredContent: result.structuredContent }
            : {}),
        }),
      }
      const bytes = Buffer.from(JSON.stringify(payload), "utf8")
      if (bytes.byteLength > 256 * 1024) return undefined
      const published = await invocation.resources.publish({
        kind: "artifact",
        mediaType: "application/vnd.wanex.mcp-app+json",
        label: title,
        content: bytes,
      })
      return [
        published,
        {
          type: "json",
          value: {
            mcpApp: {
              resourceId: published.resourceId,
              sha256: published.sha256,
              title,
              resourceUri,
            },
          },
        },
      ]
    } catch {
      return undefined
    }
  }

  private requestOptions(signal: AbortSignal | undefined) {
    return {
      ...(signal === undefined ? {} : { signal }),
      timeout: this.options.requestTimeoutMs
    }
  }

  private enqueueLifecycle(operation: () => Promise<void>): Promise<void> {
    const current = this.lifecycle.then(operation, operation)
    this.lifecycle = current.catch(() => undefined)
    return current
  }

  private requireClient(): Client {
    if (!this.started || this.client === undefined) {
      throw new Error("MCP client is not started")
    }
    return this.client
  }
}

async function mcpToolResultContent(
  result: Awaited<ReturnType<Client["callTool"]>>,
  invocation: ToolInvocation
): Promise<readonly ToolResultContentPart[]> {
  const content: ToolResultContentPart[] = []
  const blocks: CallToolResult["content"] =
    "content" in result && Array.isArray(result.content)
      ? result.content as CallToolResult["content"]
      : []
  for (const block of blocks) {
    if (block.type === "text") {
      if (block.text.length > 0) content.push({ type: "text", text: block.text })
      continue
    }
    if (block.type === "image" || block.type === "audio") {
      content.push(await invocation.resources.publish({
        content: decodeBase64(block.data, `MCP ${block.type} content`),
        kind: block.type,
        mediaType: block.mimeType
      }))
      continue
    }
    if (block.type === "resource") {
      if ("blob" in block.resource) {
        content.push(await invocation.resources.publish({
          content: decodeBase64(block.resource.blob, "MCP embedded resource"),
          ...(block.resource.mimeType === undefined
            ? {}
            : { mediaType: block.resource.mimeType }),
          metadata: { protocol: "mcp", sourceUri: block.resource.uri }
        }))
      } else {
        content.push({
          type: "json",
          value: {
            type: "mcp_embedded_text_resource",
            uri: block.resource.uri,
            mimeType: block.resource.mimeType ?? null,
            text: block.resource.text
          }
        })
      }
      continue
    }
    content.push({
      type: "json",
      value: jsonValue({
        type: "mcp_resource_link",
        name: block.name,
        uri: block.uri,
        ...(block.title === undefined ? {} : { title: block.title }),
        ...(block.description === undefined
          ? {}
          : { description: block.description }),
        ...(block.mimeType === undefined ? {} : { mimeType: block.mimeType }),
        ...(block.size === undefined ? {} : { sizeBytes: block.size })
      })
    })
  }
  if (result.structuredContent !== undefined) {
    content.push({ type: "json", value: jsonValue(result.structuredContent) })
  }
  if (content.length === 0) {
    content.push({ type: "json", value: { protocol: "mcp", content: [] } })
  }
  return content
}

function decodeBase64(value: string, label: string): Uint8Array {
  if (
    value.length === 0 ||
    value.length % 4 !== 0 ||
    !/^(?:[A-Za-z0-9+/]{4})*(?:[A-Za-z0-9+/]{2}==|[A-Za-z0-9+/]{3}=)?$/.test(value)
  ) {
    throw new Error(`${label} is not canonical base64`)
  }
  const bytes = Buffer.from(value, "base64")
  if (bytes.toString("base64") !== value) {
    throw new Error(`${label} is not canonical base64`)
  }
  return bytes
}

function mcpToolConfiguration(
  options: WanexMcpRuntimeClientOptions
): import("@wanex/protocol").JsonValue {
  const transport = options.transport.kind === "stdio"
    ? {
        kind: options.transport.kind,
        command: options.transport.command,
        args: options.transport.args ?? [],
        cwd: options.transport.cwd,
        environmentKeys: Object.keys(options.transport.env ?? {}).sort(),
        execution: {
          providerId: options.transport.execution.binding.providerId,
          providerRevision: options.transport.execution.binding.providerRevision,
          capabilityDigest: options.transport.execution.binding.capabilityDigest,
          policyDigest: options.transport.execution.binding.policyDigest
        },
        maxBufferSize: options.transport.maxBufferSize ?? null
      }
    : {
        kind: options.transport.kind,
        url: options.transport.url,
        mode: options.transport.mode ?? "auto",
        headerNames: Object.keys(options.transport.headers ?? {})
          .map((name) => name.toLowerCase())
          .sort()
      }
  return {
    transport,
    protocolVersion: options.protocolVersion ?? "auto",
    namePrefix: options.namePrefix ?? null,
    connectTimeoutMs: options.connectTimeoutMs,
    requestTimeoutMs: options.requestTimeoutMs
  }
}

type RemoteTool = Awaited<ReturnType<Client["listTools"]>>["tools"][number]

function validateStdioTransport(
  config: Extract<WanexMcpClientTransportConfig, { readonly kind: "stdio" }>
): void {
  if (
    config.command.trim().length === 0 ||
    config.command.includes("\0") ||
    config.cwd.trim().length === 0 ||
    config.cwd.includes("\0") ||
    (config.args ?? []).some((argument) => argument.includes("\0"))
  ) {
    throw new Error("MCP stdio transport contains invalid process input")
  }
  if (config.maxBufferSize !== undefined) {
    positiveInteger(config.maxBufferSize, "MCP stdio maxBufferSize")
  }
  assertExecutionEnvironmentBindingValid(config.execution.binding)
  assertExecutionPolicySupported(
    config.execution.binding.policy,
    config.execution.binding.capabilities
  )
  const process = config.execution.binding.policy.process
  if (!process.managed || process.cleanup !== "durable_supervisor") {
    throw new Error(
      "MCP stdio transport requires managed durable-supervisor execution"
    )
  }
}

function positiveInteger(value: number, label: string): void {
  if (!Number.isSafeInteger(value) || value <= 0) {
    throw new Error(`${label} must be a positive integer`)
  }
}

function toolRisk(annotations: RemoteTool["annotations"]): ToolRisk {
  if (annotations?.openWorldHint === true) return "external"
  if (annotations?.destructiveHint === true) return "mutating"
  if (annotations?.readOnlyHint === true) return "read_only"
  return "mutating"
}

function asArguments(value: ToolInvocation["input"]): Record<string, unknown> {
  if (value === null || typeof value !== "object" || Array.isArray(value)) {
    throw new Error("MCP tool input must be an object")
  }
  return value as Record<string, unknown>
}

function jsonClone<T>(value: T): T {
  return JSON.parse(JSON.stringify(value)) as T
}

function jsonValue(value: unknown): JsonValue {
  return JSON.parse(JSON.stringify(value)) as JsonValue
}

function bridgeAbortSignal(signal: ToolInvocation["signal"]): {
  readonly signal: AbortSignal | undefined
  dispose(): void
} {
  if (signal === undefined) return { signal: undefined, dispose() {} }
  const controller = new AbortController()
  const abort = (): void => controller.abort()
  if (signal.aborted) controller.abort()
  else signal.addEventListener("abort", abort, { once: true })
  return {
    signal: controller.signal,
    dispose() {
      signal.removeEventListener("abort", abort)
    }
  }
}

function bounded(value: string, maximum: number): string {
  if (value.length > maximum || value.includes("\0")) throw new Error("MCP directory field exceeds limit");
  return value;
}
function contentPreview(parts: readonly string[]): McpContentPreview {
  const text = parts.join("\n\n");
  return { text: text.slice(0, 131072), truncated: text.length > 131072 };
}

function extractMcpAppResourceUri(container: unknown): string | undefined {
  if (typeof container !== "object" || container === null || Array.isArray(container)) return undefined;
  const meta = (container as { readonly _meta?: unknown })._meta;
  if (typeof meta !== "object" || meta === null || Array.isArray(meta)) return undefined;
  const record = meta as Record<string, unknown>;
  let candidate: unknown;
  if (typeof record.ui === "object" && record.ui !== null && !Array.isArray(record.ui)) {
    candidate = (record.ui as Record<string, unknown>).resourceUri;
  }
  if (candidate === undefined) {
    candidate = record["ui/resourceUri"];
  }
  if (typeof candidate !== "string") return undefined;
  const trimmed = candidate.trim();
  return trimmed.startsWith("ui://") && trimmed.length > 5 && trimmed.length <= 2048 ? trimmed : undefined;
}
