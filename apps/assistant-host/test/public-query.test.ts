import { expect, it } from "vite-plus/test";
import { isPublicAddress, readPublicUrl } from "../src/public-query/http.js";

it.each(["127.0.0.1", "10.1.2.3", "169.254.169.254", "100.64.0.1", "192.0.2.1", "::1", "fc00::1", "::ffff:127.0.0.1", "2001:db8::1"])(
  "rejects nonpublic address %s",
  address => expect(isPublicAddress(address)).toBe(false),
);
it.each(["1.1.1.1", "8.8.8.8", "2606:4700::1111"])(
  "allows public address %s",
  address => expect(isPublicAddress(address)).toBe(true),
);
it("rejects a redirect to a private address before connecting", async () => {
  const requested: string[] = [];
  await expect(readPublicUrl(new URL("https://example.com/"), undefined, {
    async lookup() { return [{ address: "1.1.1.1", family: 4 }]; },
    async request(url, address) {
      requested.push(address.address);
      expect(url.host).toBe("example.com");
      return { status: 302, type: "", location: "http://127.0.0.1/internal", body: "" };
    },
  })).rejects.toMatchObject({ code: "destination_blocked" });
  expect(requested).toEqual(["1.1.1.1"]);
});

it("cancels while waiting for DNS and never connects", async () => {
  const owner = new AbortController();
  const result = readPublicUrl(new URL("https://example.com"), owner.signal, {
    lookup: () => new Promise(() => {}),
    async request() { throw new Error("Unexpected connection"); },
  });
  owner.abort();
  await expect(result).rejects.toMatchObject({ code: "cancelled" });
});

it.each(["http://2130706433/", "http://[::ffff:127.0.0.1]/", "http://169.254.169.254/"])(
  "blocks a private URL before opening a socket %s",
  async input => {
    const result = readPublicUrl(new URL(input), undefined, {
      async lookup() { throw new Error("Unexpected DNS lookup"); },
      async request() { throw new Error("Unexpected connection"); },
    });
    await expect(result).rejects.toMatchObject({ code: "destination_blocked" });
  },
);

it("bounds a chunked response by bytes before decoding", async () => {
  const { Readable } = await import("node:stream");
  const { collectPublicResponse } = await import("../src/public-query/http.js");
  const source = Object.assign(Readable.from([Buffer.alloc(900_000), Buffer.alloc(200_000)]), {
    statusCode: 200,
    headers: { "content-type": "text/plain" },
  });
  await expect(collectPublicResponse(source as unknown as import("node:http").IncomingMessage))
    .rejects.toMatchObject({ code: "response_too_large" });
  expect(source.destroyed).toBe(true);
});

it("keeps the configured proxy route confined to fixed weather endpoints", async () => {
  const called: string[] = [];
  const transport = {
    async lookup() { return [{ address: "8.8.8.8", family: 4 }]; },
    async request(url: URL) {
      called.push(url.origin);
      return { status: 302, type: "", location: "https://example.com/forecast", body: "" };
    },
  };
  await expect(readPublicUrl(new URL("https://example.com"), undefined, transport, "weather"))
    .rejects.toMatchObject({ code: "destination_blocked" });
  expect(called).toEqual([]);
  await expect(readPublicUrl(new URL("https://api.open-meteo.com/v1/forecast"), undefined, transport, "weather"))
    .rejects.toMatchObject({ code: "destination_blocked" });
  expect(called).toEqual(["https://api.open-meteo.com"]);
});
