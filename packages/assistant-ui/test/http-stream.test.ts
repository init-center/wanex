import { afterEach, expect, it, vi } from "vite-plus/test";
import { createHttpClient } from "../src/client/http-client.js";
import type { ClientEvent } from "../src/client/contracts.js";

afterEach(() => vi.useRealTimers());

it("starts a pre-snapshot subscription at the admitted cursor and reconnects after EOF", async () => {
  vi.useFakeTimers();
  const requests: { url: string; init?: RequestInit }[] = [];
  let live: ReadableStreamDefaultController<Uint8Array> | undefined;
  const events: ClientEvent[] = [];
  const fetch = vi.fn(async (url: string | URL | Request, init?: RequestInit) => {
    requests.push({ url: String(url), ...(init === undefined ? {} : { init }) });
    if (String(url) === "/request")
      return Response.json({
        ok: true,
        operation: "snapshot",
        snapshot: { eventStreamId: "stream", eventCursor: 200 },
      });
    return new Response(
      new ReadableStream<Uint8Array>({
        start(controller) {
          if (requests.filter((item) => item.url === "/events").length === 1) controller.close();
          else {
            live = controller;
            init?.signal?.addEventListener("abort", () => controller.close(), { once: true });
          }
        },
      }),
      { headers: { "content-type": "text/event-stream" } },
    );
  });
  const client = createHttpClient({
    requestPath: "/request",
    eventStreamPath: "/events",
    hostSessionToken: "local",
    fetch,
  });
  const unsubscribe = client.subscribe!((event) => events.push(event));
  expect(requests).toHaveLength(0);
  await client.readInitialSnapshot!();
  await vi.advanceTimersByTimeAsync(250);
  expect(requests.filter((item) => item.url === "/events")).toHaveLength(2);
  expect(new Headers(requests[1]!.init?.headers).get("last-event-id")).toBe("stream:200");
  const event = {
    id: "stream:201",
    sequence: 201,
    type: "assistant.surface.team.invalidated",
    command: "readTeamConversation",
    at: 1,
    team: {
      kind: "assistant.team.invalidated",
      sequence: 1,
      cause: "round_changed",
      at: 1,
      conversationId: "team",
    },
  };
  live!.enqueue(
    new TextEncoder().encode(
      `data: ${JSON.stringify({ kind: "assistant.surface-stream.event", streamId: "stream", event })}\n\n`,
    ),
  );
  await vi.advanceTimersByTimeAsync(0);
  expect(events).toContainEqual({ kind: "snapshot-invalidated", position: { streamId: "stream", sequence: 201 } });
  unsubscribe();
  await vi.advanceTimersByTimeAsync(10_000);
  expect(requests.filter((item) => item.url === "/events")).toHaveLength(2);
});

it("keeps new attention frames through a racing refresh and suppresses historical/reconnected duplicates", async () => {
  const events: ClientEvent[] = [];
  let live!: ReadableStreamDefaultController<Uint8Array>;
  let cursor = 10;
  const fetch = vi.fn(async (url: string | URL | Request) => String(url) === "/request"
    ? Response.json({ ok: true, operation: cursor === 10 ? "snapshot" : "refresh", snapshot: { eventStreamId: "stream", eventCursor: cursor } })
    : new Response(new ReadableStream<Uint8Array>({ start(controller) { live = controller; } })));
  const client = createHttpClient({ requestPath: "/request", eventStreamPath: "/events", hostSessionToken: "local", fetch });
  const unsubscribe = client.subscribe!(event => events.push(event));
  await client.readInitialSnapshot!();
  cursor = 11;
  await client.readSnapshot();
  const frame = (sequence: number) => new TextEncoder().encode(`data: ${JSON.stringify({ kind: "assistant.surface-stream.event", streamId: "stream", event: {
    id: `stream:${sequence}`, sequence, at: 1, type: "assistant.surface.team.invalidated", command: "readTeamConversation", team: {
      kind: "assistant.team.invalidated", sequence: 1, at: 1, cause: "round_changed", conversationId: "g", attention: { id: "outcome", state: "completed", at: 1 },
    },
  } })}\n\n`);
  live.enqueue(frame(10)); live.enqueue(frame(11)); live.enqueue(frame(11));
  await vi.waitFor(() => expect(events.filter(event => event.kind === "snapshot-invalidated")).toEqual([
    { kind: "snapshot-invalidated", position: { streamId: "stream", sequence: 11 }, conversationId: "g", attention: { id: "outcome", state: "completed", at: 1 } },
  ]));
  events.length = 0;
  live.enqueue(frame(13));
  await vi.waitFor(() => expect(events).toEqual([{ kind: "snapshot-invalidated" }]));
  cursor = 13;
  await client.readSnapshot();
  live.enqueue(frame(14));
  await vi.waitFor(() => expect(events).toHaveLength(2));
  expect(events[1]).toMatchObject({ conversationId: "g", attention: { state: "completed" } });
  unsubscribe(); live.close();
});
