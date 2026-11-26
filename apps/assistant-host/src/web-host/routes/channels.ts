import type { IncomingMessage, ServerResponse } from "node:http";
import {
  LocalChannelError,
  type ChannelDmPolicy,
  type ConnectChannelRequest,
  type LocalChannelPort,
} from "../../channels/model.js";
import { WebHostHttpError } from "../http-error.js";
import { readJsonBody } from "../request-body.js";
import { sendJson } from "../response.js";

export async function handleChannelSettings(request: {
  readonly channels?: LocalChannelPort;
  readonly maxBodyBytes: number;
  readonly request: IncomingMessage;
  readonly response: ServerResponse;
}): Promise<void> {
  if (request.channels === undefined) {
    throw new WebHostHttpError(404, "not_found", "Channel settings are not available");
  }
  try {
    if (request.request.method === "GET") {
      const channels = await request.channels.listChannels();
      sendJson(request.response, 200, {
        ok: true,
        kind: "web.channels-list",
        channels,
      });
      return;
    }

    const body = await readJsonBody(request.request, request.maxBodyBytes);
    if (typeof body !== "object" || body === null || Array.isArray(body)) {
      throw new LocalChannelError(400, "invalid_configuration", "Channel request must be a JSON object.");
    }
    const raw = body as Record<string, unknown>;
    const operation = typeof raw.operation === "string" ? raw.operation : "";
    const payload =
      typeof raw.request === "object" && raw.request !== null && !Array.isArray(raw.request)
        ? (raw.request as Record<string, unknown>)
        : {};

    switch (operation) {
      case "start-qr": {
        if (payload.platform !== "wechat") {
          throw new LocalChannelError(400, "invalid_configuration", "Unsupported QR platform.");
        }
        const result = await request.channels.startQrOnboarding({
          platform: "wechat",
          ...(typeof payload.channelId === "string" && payload.channelId.trim().length > 0
            ? { channelId: payload.channelId.trim() }
            : {}),
        });
        sendJson(request.response, 200, { ok: true, kind: "web.channel-qr-start", result });
        return;
      }
      case "poll-qr": {
        const onboardingId = requiredString(payload.onboardingId, "onboardingId");
        const result = await request.channels.pollQrOnboarding({ onboardingId });
        sendJson(request.response, 200, { ok: true, kind: "web.channel-qr-status", result });
        return;
      }
      case "cancel-qr": {
        const onboardingId = requiredString(payload.onboardingId, "onboardingId");
        await request.channels.cancelQrOnboarding({ onboardingId });
        sendJson(request.response, 200, { ok: true, kind: "web.channel-qr-cancelled" });
        return;
      }
      case "connect-telegram": {
        const botToken = requiredString(payload.botToken, "botToken");
        const channel = await request.channels.connectTelegram({
          botToken,
          ...(typeof payload.label === "string" && payload.label.trim().length > 0
            ? { label: payload.label.trim() }
            : {}),
          ...(typeof payload.assistantId === "string" && payload.assistantId.trim().length > 0
            ? { assistantId: payload.assistantId.trim() }
            : {}),
        });
        sendJson(request.response, 200, { ok: true, kind: "web.channel-account", channel });
        return;
      }
      case "connect-channel": {
        const connectReq = parseConnectChannelRequest(payload);
        const channel = await request.channels.connectChannel(connectReq);
        sendJson(request.response, 200, { ok: true, kind: "web.channel-account", channel });
        return;
      }
      case "refresh-owner-pairing": {
        const channelId = requiredString(payload.channelId, "channelId");
        const channel = await request.channels.refreshOwnerPairing({ channelId });
        sendJson(request.response, 200, { ok: true, kind: "web.channel-account", channel });
        return;
      }
      case "wait-owner-pairing": {
        const channelId = requiredString(payload.channelId, "channelId");
        const disconnect = new AbortController();
        const onClose = () => {
          if (!request.response.writableEnded) disconnect.abort();
        };
        request.response.once("close", onClose);
        try {
          const channel = await request.channels.waitOwnerPairing({ channelId }, disconnect.signal);
          if (disconnect.signal.aborted || request.response.writableEnded) return;
          sendJson(request.response, 200, { ok: true, kind: "web.channel-account", channel });
        } finally {
          request.response.off("close", onClose);
        }
        return;
      }
      case "update-channel": {
        const channelId = requiredString(payload.channelId, "channelId");
        const dmPolicy: ChannelDmPolicy | undefined =
          payload.dmPolicy === "owner_only" || payload.dmPolicy === "allowlist"
            ? payload.dmPolicy
            : undefined;
        const allowedPeerIds = Array.isArray(payload.allowedPeerIds)
          ? payload.allowedPeerIds.filter((item): item is string => typeof item === "string")
          : undefined;
        const assistantId =
          payload.assistantId === null
            ? null
            : typeof payload.assistantId === "string"
              ? payload.assistantId
              : undefined;
        const channel = await request.channels.updateChannel({
          channelId,
          ...(typeof payload.label === "string" ? { label: payload.label } : {}),
          ...(typeof payload.enabled === "boolean" ? { enabled: payload.enabled } : {}),
          ...(dmPolicy === undefined ? {} : { dmPolicy }),
          ...(allowedPeerIds === undefined ? {} : { allowedPeerIds }),
          ...(typeof payload.allowGroups === "boolean" ? { allowGroups: payload.allowGroups } : {}),
          ...(assistantId === undefined ? {} : { assistantId }),
        });
        sendJson(request.response, 200, { ok: true, kind: "web.channel-account", channel });
        return;
      }
      case "send-test": {
        const channelId = requiredString(payload.channelId, "channelId");
        const result = await request.channels.sendTestMessage({ channelId });
        sendJson(request.response, 200, { ok: true, kind: "web.channel-test", result });
        return;
      }
      case "list-schedule-pushes": {
        const bindings = await request.channels.listSchedulePushes();
        sendJson(request.response, 200, {
          ok: true,
          kind: "web.channel-schedule-pushes",
          bindings,
        });
        return;
      }
      case "set-schedule-push": {
        const scheduleId = requiredString(payload.scheduleId, "scheduleId");
        const channelId =
          payload.channelId === null || payload.channelId === ""
            ? null
            : requiredString(payload.channelId, "channelId");
        const binding = await request.channels.setSchedulePush({ scheduleId, channelId });
        sendJson(request.response, 200, {
          ok: true,
          kind: "web.channel-schedule-push",
          binding,
        });
        return;
      }
      case "disconnect-channel": {
        const channelId = requiredString(payload.channelId, "channelId");
        await request.channels.disconnectChannel({ channelId });
        sendJson(request.response, 200, { ok: true, kind: "web.channel-disconnected" });
        return;
      }
      default:
        throw new LocalChannelError(400, "invalid_configuration", "Unknown channel operation.");
    }
  } catch (error) {
    if (error instanceof LocalChannelError) {
      sendJson(request.response, error.statusCode, {
        ok: false,
        error: {
          code: error.code,
          message: error.message,
        },
      });
      return;
    }
    throw error;
  }
}

function parseConnectChannelRequest(payload: Record<string, unknown>): ConnectChannelRequest {
  const label =
    typeof payload.label === "string" && payload.label.trim().length > 0
      ? payload.label.trim()
      : undefined;
  const assistantId =
    typeof payload.assistantId === "string" && payload.assistantId.trim().length > 0
      ? payload.assistantId.trim()
      : undefined;
  const common = {
    ...(label === undefined ? {} : { label }),
    ...(assistantId === undefined ? {} : { assistantId }),
  };

  switch (payload.platform) {
    case "feishu":
      return {
        platform: "feishu",
        appId: requiredString(payload.appId, "appId"),
        appSecret: requiredString(payload.appSecret, "appSecret"),
        ...(payload.domain === "lark" || payload.domain === "feishu"
          ? { domain: payload.domain }
          : {}),
        ...common,
      };
    case "wecom":
      return {
        platform: "wecom",
        botId: requiredString(payload.botId, "botId"),
        secret: requiredString(payload.secret, "secret"),
        ...common,
      };
    case "dingtalk":
      return {
        platform: "dingtalk",
        clientId: requiredString(payload.clientId, "clientId"),
        clientSecret: requiredString(payload.clientSecret, "clientSecret"),
        ...common,
      };
    case "qq":
      return {
        platform: "qq",
        appId: requiredString(payload.appId, "appId"),
        clientSecret: requiredString(payload.clientSecret, "clientSecret"),
        ...common,
      };
    default:
      throw new LocalChannelError(400, "invalid_configuration", "Unsupported channel platform.");
  }
}

function requiredString(value: unknown, field: string): string {
  if (typeof value !== "string" || value.trim().length === 0) {
    throw new LocalChannelError(400, "invalid_configuration", `Missing required field: ${field}.`);
  }
  return value.trim();
}
