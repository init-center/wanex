import { expect, it, vi } from "vitest";
import { createHttpClient } from "../src/client/http-client.js";
import { modelSuggestions, providerModelList, ProviderModelDiscoveryError } from "../src/client/model-discovery.js";

it("reads existing catalog suggestions using an authenticated GET with no body", async () => {
  const fetch = vi.fn<typeof globalThis.fetch>(async () => Response.json({ ok: true, suggestions: { providers: { openai: ["gpt-test", "gpt-test"] } } }));
  const client = createHttpClient({ requestPath: "/request", modelCatalogRefreshPath: "/catalog", hostSessionToken: "host-token", fetch });
  expect(await client.readModelCatalog!()).toEqual({ kind: "web.model-catalog", suggestions: { openai: ["gpt-test"] } });
  expect(fetch).toHaveBeenCalledTimes(1);
  const [url, init] = fetch.mock.calls[0]!;
  expect(url).toBe("/catalog"); expect(init?.method).toBe("GET"); expect(init?.body).toBeUndefined();
  expect(init?.headers).toMatchObject({ "x-wanex-host-session": "host-token" });
});

it("discovers models through the Host provider route without dispatch or snapshot adoption", async () => {
  const fetch = vi.fn<typeof globalThis.fetch>(async () => Response.json({ ok: true, models: { kind: "assistant-host.provider-model-list", source: "provider", models: [{ id: "vendor/model", name: "Vendor Model" }, { id: "vendor/model" }] } }));
  const client = createHttpClient({ requestPath: "/request", providerManagementPath: "/providers", hostSessionToken: "host-token", fetch });
  const request = { presetId: "openai-compatible" as const, baseUrl: "http://localhost:1234/v1", credential: "transient-key" };
  expect(await client.discoverProviderModels!(request)).toEqual({ kind: "assistant-host.provider-model-list", source: "provider", models: [{ id: "vendor/model", name: "Vendor Model" }] });
  expect(fetch).toHaveBeenCalledTimes(1);
  const [url, init] = fetch.mock.calls[0]!;
  expect(url).toBe("/providers/models"); expect(init?.method).toBe("POST");
  expect(JSON.parse(String(init?.body))).toEqual(request);
});

it("exposes no discovery or catalog-read capability when its Host path is missing", () => {
  const client = createHttpClient({ requestPath: "/request", hostSessionToken: "host-token", fetch: vi.fn() });
  expect(client.readModelCatalog).toBeUndefined(); expect(client.discoverProviderModels).toBeUndefined();
});

it("carries only a semantic failure code and does not expose raw failure content", async () => {
  const fetch = vi.fn<typeof globalThis.fetch>(async () => Response.json({ ok: false, error: { code: "provider_model_discovery_authentication_failed", message: "PRIVATE_KEY_AND_URL" } }, { status: 502 }));
  const client = createHttpClient({ requestPath: "/request", providerManagementPath: "/providers", hostSessionToken: "token", fetch });
  const error = await client.discoverProviderModels!({ presetId: "openai" }).catch(reason => reason as ProviderModelDiscoveryError);
  expect(error).toBeInstanceOf(ProviderModelDiscoveryError);
  if (!(error instanceof ProviderModelDiscoveryError)) throw new Error("Expected a discovery failure");
  expect(error.code).toBe("provider_model_discovery_authentication_failed");
  expect(error.message).not.toContain("PRIVATE_KEY_AND_URL");
});

it.each([null, {}, { kind: "assistant-host.provider-model-list", source: "provider", models: [{ id: "bad\nID" }] },
  { kind: "assistant-host.provider-model-list", source: "provider", models: Array.from({ length: 513 }, () => ({ id: "model" })) },
])("rejects malformed provider model read models", value => {
  expect(() => providerModelList(value)).toThrow(ProviderModelDiscoveryError);
});

it.each([null, { openai: "not-an-array" }, { openai: ["bad\u0000id"] }, { openai: Array(513).fill("model") }])("rejects malformed catalog suggestions", value => {
  expect(() => modelSuggestions(value)).toThrow("Invalid model catalog response");
});
