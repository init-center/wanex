import { lookup } from "node:dns/promises";
import { request as plainRequest, type IncomingMessage } from "node:http";
import { Agent as HttpsAgent, request as tlsRequest } from "node:https";
import { BlockList, isIP } from "node:net";
import type { RuntimeAbortSignal } from "@wanex/protocol";

const MAX_BYTES = 1024 * 1024;
const MAX_REDIRECTS = 4;
const blockedIpv4 = new BlockList();
for (const [host, bits] of [
  ["0.0.0.0", 8], ["10.0.0.0", 8], ["100.64.0.0", 10], ["127.0.0.0", 8],
  ["169.254.0.0", 16], ["172.16.0.0", 12], ["192.0.0.0", 24], ["192.0.2.0", 24],
  ["192.88.99.0", 24], ["192.168.0.0", 16], ["198.18.0.0", 15], ["198.51.100.0", 24],
  ["203.0.113.0", 24], ["224.0.0.0", 3],
] as const) blockedIpv4.addSubnet(host, bits, "ipv4");

const globalIpv6 = new BlockList();
globalIpv6.addSubnet("2000::", 3, "ipv6");
const blockedIpv6 = new BlockList();
for (const [host, bits] of [
  ["2001::", 23], ["2001:db8::", 32], ["2002::", 16], ["3fff::", 20],
] as const) blockedIpv6.addSubnet(host, bits, "ipv6");

export function isPublicAddress(address: string): boolean {
  if (address.includes("%")) return false;
  const family = isIP(address);
  if (family === 4) return !blockedIpv4.check(address, "ipv4");
  return family === 6 && globalIpv6.check(address, "ipv6") && !blockedIpv6.check(address, "ipv6");
}

export type PublicQueryFailure =
  | "destination_blocked" | "invalid_input" | "connection_failed" | "timeout"
  | "unsupported_content" | "response_too_large" | "not_found" | "http_error"
  | "redirect_limit" | "invalid_response" | "ambiguous_location" | "cancelled"
  | "access_denied" | "rate_limited";

export class PublicQueryError extends Error {
  readonly code: PublicQueryFailure;

  constructor(code: PublicQueryFailure) {
    super(code);
    this.code = code;
  }
}

interface Address { readonly address: string; readonly family: number }
interface Response {
  readonly status: number;
  readonly type: string;
  readonly location?: string;
  readonly body: string;
}

export interface PublicQueryTransport {
  lookup(host: string): Promise<readonly Address[]>;
  request(url: URL, address: Address, signal: AbortSignal, route: "public" | "weather"): Promise<Response>;
}

export type WeatherProxyEnvironment = Readonly<Partial<Record<"HTTPS_PROXY" | "https_proxy" | "NO_PROXY" | "no_proxy", string | undefined>>>;

export function publicUrl(value: string): URL {
  try {
    if (value.length > 4096) throw new Error("URL length");
    const parsed = new URL(value);
    if (!["http:", "https:"].includes(parsed.protocol) || parsed.username || parsed.password || parsed.port)
      throw new Error("URL scheme, credentials or port");
    parsed.hash = "";
    return parsed;
  } catch {
    throw new PublicQueryError("invalid_input");
  }
}

export async function readPublicUrl(
  url: URL,
  upstream?: RuntimeAbortSignal,
  transport: PublicQueryTransport = transportOverHttp,
  route: "public" | "weather" = "public",
): Promise<Response & { readonly url: string }> {
  const controller = new AbortController();
  const cancel = () => controller.abort(new PublicQueryError("cancelled"));
  if (upstream?.aborted) cancel();
  upstream?.addEventListener("abort", cancel, { once: true });
  const timer = setTimeout(() => controller.abort(new PublicQueryError("timeout")), 8000);
  const { signal } = controller;
  try {
    let current = publicUrl(url.href);
    if (route === "weather" && !isWeatherEndpoint(current))
      throw new PublicQueryError("destination_blocked");
    for (let hop = 0; ; hop++) {
      signal.throwIfAborted();
      const host = current.hostname.replace(/^\[|\]$/gu, "");
      const family = isIP(host);
      const addresses = family === 0
        ? await abortable(transport.lookup(host), signal)
        : [{ address: host, family }];
      if (!addresses.length || addresses.some(item =>
        isIP(item.address) !== item.family || !isPublicAddress(item.address)
      )) throw new PublicQueryError("destination_blocked");
      // Use the same validated address for the actual socket. The URL hostname
      // still owns the HTTP Host header and TLS certificate verification.
      const address = addresses.find(item => item.family === 4) ?? addresses[0]!;
      const response = await abortable(transport.request(current, address, signal, route), signal);
      if ([301, 302, 303, 307, 308].includes(response.status) && response.location) {
        if (hop === MAX_REDIRECTS) throw new PublicQueryError("redirect_limit");
        const next = publicUrl(new URL(response.location, current).href);
        if (route === "weather" ? next.origin !== current.origin || !isWeatherEndpoint(next)
          : current.protocol === "https:" && next.protocol !== "https:")
          throw new PublicQueryError("destination_blocked");
        current = next;
        continue;
      }
      if (response.status < 200 || response.status >= 300) {
        const statuses: Record<number, PublicQueryFailure> = { 401: "access_denied", 403: "access_denied", 404: "not_found", 429: "rate_limited" };
        throw new PublicQueryError(statuses[response.status] ?? "http_error");
      }
      return { ...response, url: current.href };
    }
  } catch (error) {
    signal.throwIfAborted();
    throw error instanceof PublicQueryError ? error : new PublicQueryError("connection_failed");
  } finally {
    clearTimeout(timer);
    upstream?.removeEventListener("abort", cancel);
  }
}

function abortable<T>(work: Promise<T>, signal: AbortSignal): Promise<T> {
  return new Promise((resolve, reject) => {
    const abort = () => {
      signal.removeEventListener("abort", abort);
      reject(signal.reason);
    };
    signal.addEventListener("abort", abort, { once: true });
    if (signal.aborted) abort();
    void work.then(resolve, reject).finally(() => signal.removeEventListener("abort", abort));
  });
}

function isWeatherEndpoint(url: URL): boolean {
  return (url.origin === "https://geocoding-api.open-meteo.com" && url.pathname === "/v1/search") ||
    (url.origin === "https://api.open-meteo.com" && url.pathname === "/v1/forecast");
}

export function readWeatherUrl(url: URL, signal?: RuntimeAbortSignal, proxyEnvironment?: WeatherProxyEnvironment) {
  return readPublicUrl(url, signal, proxyEnvironment ? createHttpTransport(proxyEnvironment) : transportOverHttp, "weather");
}

const transportOverHttp = createHttpTransport();

function createHttpTransport(proxyEnvironment?: WeatherProxyEnvironment): PublicQueryTransport {
  const { https_proxy, HTTPS_PROXY, no_proxy, NO_PROXY } = proxyEnvironment ?? {};
  return {
    lookup: host => lookup(host, { all: true }),
    request(url, address, signal, route) {
      return new Promise((resolve, reject) => {
        const send = url.protocol === "https:" ? tlsRequest : plainRequest;
        // Only fixed HTTPS data origins may use the operator's configured proxy.
        // A general web URL always connects directly to the checked address.
        const proxyConfigured = route === "weather" && !!(https_proxy || HTTPS_PROXY);
        const agent = proxyConfigured ? new HttpsAgent({
          proxyEnv: { https_proxy, HTTPS_PROXY, no_proxy, NO_PROXY },
        }) : undefined;
        const request = send(url, {
          agent: agent ?? false,
          signal,
          family: address.family,
          lookup: (_host, _options, done) => done(null, address.address, address.family),
          headers: {
            accept: "text/html, application/json, text/plain, application/xhtml+xml",
            "accept-encoding": "identity",
            "user-agent": "Wanex/1.0 (+public-web-reader)",
          },
        }, response => {
          void collectPublicResponse(response).then(resolve, reject);
        });
        request.once("error", reject);
        request.once("close", () => agent?.destroy());
        request.end();
      });
    },
  };
}

export async function collectPublicResponse(response: IncomingMessage): Promise<Response> {
  const status = response.statusCode ?? 0;
  const type = response.headers["content-type"] ?? "";
  const location = response.headers.location;
  if (status < 200 || status >= 300) {
    response.destroy();
    return { status, type, ...(location === undefined ? {} : { location }), body: "" };
  }
  const mime = type.split(";", 1)[0]!.trim().toLowerCase();
  const supported = ["text/html", "text/plain", "application/xhtml+xml", "application/json"].includes(mime) ||
    /^application\/[a-z0-9.+-]+\+json$/u.test(mime);
  if (!supported || (response.headers["content-encoding"] ?? "identity").trim().toLowerCase() !== "identity") {
    response.destroy();
    throw new PublicQueryError("unsupported_content");
  }
  if (Number(response.headers["content-length"]) > MAX_BYTES) {
    response.destroy();
    throw new PublicQueryError("response_too_large");
  }
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const chunk of response) {
    const bytes = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
    size += bytes.length;
    if (size > MAX_BYTES) throw new PublicQueryError("response_too_large");
    chunks.push(bytes);
  }
  const encoding = /;\s*charset\s*=\s*["']?([\w-]+)/iu.exec(type)?.[1] ?? "utf-8";
  let decoder: TextDecoder;
  try {
    decoder = new TextDecoder(encoding);
  } catch {
    throw new PublicQueryError("unsupported_content");
  }
  return { status, type, body: decoder.decode(Buffer.concat(chunks, size)) };
}
