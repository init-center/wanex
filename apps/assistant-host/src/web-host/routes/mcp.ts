import type { IncomingMessage, ServerResponse } from "node:http"
import type { LocalMcpSettingsPort } from "../../mcp/index.js"
import {
  LocalMcpSettingsValidationError,
  parseLocalMcpSettingsCommand,
} from "../../mcp/index.js"
import { WebHostHttpError } from "../http-error.js"
import { readJsonBody } from "../request-body.js"
import { sendJson } from "../response.js"

export async function handleMcpSettings(request: {
  readonly settings?: LocalMcpSettingsPort
  readonly maxBodyBytes: number
  readonly request: IncomingMessage
  readonly response: ServerResponse
}): Promise<void> {
  if (request.settings === undefined) {
    throw new WebHostHttpError(
      404,
      "not_found",
      "MCP settings are not available"
    )
  }
  if (request.request.method === "GET") {
    sendJson(request.response, 200, {
      ok: true,
      kind: "web.mcp-server-list-response",
      servers: await request.settings.readServers(),
    })
    return
  }
  const body = await readJsonBody(request.request, request.maxBodyBytes)
  if (body && typeof body === "object" && !Array.isArray(body)) {
    const raw = body as Record<string, unknown>;
    if (["begin-auth", "auth-status", "wait-auth", "cancel-auth"].includes(raw.operation as string)) {
      const row = raw.request as Record<string, unknown>;
      if (!row || typeof row !== "object" || Object.keys(raw).some(k => k !== "request" && k !== "operation")) throw new WebHostHttpError(400, "invalid_mcp_request", "Invalid authentication request");
      const disconnect = new AbortController();
      const onClose = () => { if (!request.response.writableEnded) disconnect.abort(); };
      request.response.once("close", onClose);
      try {
        let result;
        if (raw.operation === "begin-auth") {
          if (!request.settings.beginAuth) throw new WebHostHttpError(404, "not_found", "MCP authentication is unavailable");
          if (Object.keys(row).some(k => !["serverId", "expectedRevision"].includes(k)) || typeof row.serverId !== "string" || !/^[a-z0-9][a-z0-9._-]{0,63}$/u.test(row.serverId) || !Number.isSafeInteger(row.expectedRevision)) {
            throw new WebHostHttpError(400, "invalid_mcp_request", "Invalid MCP authentication start request");
          }
          result = await request.settings.beginAuth({ serverId: row.serverId, expectedRevision: row.expectedRevision as number });
        } else {
          if (Object.keys(row).some(k => k !== "state") || typeof row.state !== "string" || !/^[a-zA-Z0-9_-]{32,64}$/u.test(row.state)) {
            throw new WebHostHttpError(400, "invalid_mcp_request", "Invalid MCP authentication state");
          }
          if (raw.operation === "auth-status") {
            if (!request.settings.authStatus) throw new WebHostHttpError(404, "not_found", "MCP authentication status is unavailable");
            result = await request.settings.authStatus({ state: row.state });
          } else if (raw.operation === "wait-auth") {
            if (!request.settings.waitAuth) throw new WebHostHttpError(404, "not_found", "MCP authentication wait is unavailable");
            result = await request.settings.waitAuth({ state: row.state }, disconnect.signal);
            if (disconnect.signal.aborted || request.response.writableEnded) return;
          } else {
            await request.settings.cancelAuth?.({ state: row.state });
            result = { status: "cancelled" };
          }
        }
        sendJson(request.response, 200, { ok: true, kind: "web.mcp-settings-response", operation: raw.operation, result }); return;
      } catch (error) {
        if (disconnect.signal.aborted || request.response.writableEnded) return;
        if (error instanceof WebHostHttpError) throw error;
        throw new WebHostHttpError(400, "mcp_auth_failed", "Authentication could not be completed");
      } finally {
        request.response.off("close", onClose);
      }
    }
    const operations = ["read-detail", "catalog", "preview-resource", "preview-prompt"];
    if (typeof raw.operation === "string" && operations.includes(raw.operation)) {
      if (Object.keys(raw).some(k => k !== "operation" && k !== "request") || !raw.request || typeof raw.request !== "object" || Array.isArray(raw.request)) throw new WebHostHttpError(400, "invalid_mcp_request", "Invalid MCP request");
      const input = raw.request as Record<string, unknown>;
      const allowed = raw.operation === "preview-resource" ? ["serverId", "uri"] : raw.operation === "preview-prompt" ? ["serverId", "name", "arguments"] : ["serverId"];
      if (Object.keys(input).some(k => !allowed.includes(k)) || typeof input.serverId !== "string" || !/^[a-z0-9][a-z0-9._-]{0,63}$/u.test(input.serverId)) throw new WebHostHttpError(400, "invalid_mcp_request", "Invalid MCP identity");
      try {
        let result;
        if (raw.operation === "read-detail") {
          if (!request.settings.readDetail) throw new WebHostHttpError(404, "not_found", "MCP detail read is unavailable");
          result = await request.settings.readDetail({ serverId: input.serverId });
        } else if (raw.operation === "catalog") {
          if (!request.settings.catalog) throw new WebHostHttpError(404, "not_found", "MCP catalog read is unavailable");
          result = await request.settings.catalog({ serverId: input.serverId });
        } else if (raw.operation === "preview-resource") {
          if (!request.settings.previewResource) throw new WebHostHttpError(404, "not_found", "MCP resource preview is unavailable");
          if (typeof input.uri !== "string" || input.uri.length > 4096) throw new WebHostHttpError(400, "invalid_mcp_request", "Invalid MCP resource URI");
          result = await request.settings.previewResource({ serverId: input.serverId, uri: input.uri });
        } else {
          if (!request.settings.previewPrompt) throw new WebHostHttpError(404, "not_found", "MCP prompt preview is unavailable");
          if (typeof input.name !== "string" || input.name.length > 256 || !input.arguments || typeof input.arguments !== "object" || Array.isArray(input.arguments)) {
            throw new WebHostHttpError(400, "invalid_mcp_request", "Invalid MCP prompt preview request");
          }
          result = await request.settings.previewPrompt({ serverId: input.serverId, name: input.name, arguments: input.arguments as Record<string,string> });
        }
        sendJson(request.response, 200, { ok: true, kind: "web.mcp-settings-response", operation: raw.operation, result }); return;
      } catch (error) {
        if (error instanceof WebHostHttpError) throw error;
        throw new WebHostHttpError(400, "mcp_detail_unavailable", "MCP detail could not be read");
      }
    }
  }
  let command
  try {
    command = parseLocalMcpSettingsCommand(body)
  } catch (error) {
    if (error instanceof LocalMcpSettingsValidationError) {
      sendJson(request.response, 400, {
        ok: false,
        error: {
          code: "invalid_mcp_settings_request",
          field: error.field,
          message: error.message,
        },
      })
      return
    }
    throw error
  }

  let result: unknown
  try {
    switch (command.operation) {
      case "stage-credential":
        result = await request.settings.stageCredential(command.request)
        break
      case "save-server":
        result = await request.settings.saveServer(command.request)
        break
      case "update-server":
        result = await request.settings.updateServer(command.request)
        break
      case "set-server-enabled":
        result = await request.settings.setServerEnabled(command.request)
        break
      case "remove-server":
        result = await request.settings.removeServer(command.request)
        break
      case "reload-servers":
        result = await request.settings.reloadServers(command.request)
        break
    }
  } catch {
    throw new WebHostHttpError(
      500,
      "mcp_settings_operation_failed",
      "MCP settings operation could not be completed"
    )
  }
  sendJson(request.response, 200, {
    ok: true,
    kind: "web.mcp-settings-response",
    operation: command.operation,
    result,
  })
}
