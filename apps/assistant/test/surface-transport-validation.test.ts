import { describe, expect, it } from "vite-plus/test";
import {
  SURFACE_COMMANDS,
  createMessageSurfaceClientTransport,
  createSurfaceClient,
  type SurfaceClientTransport,
} from "../src/surface/client.js";

describe("surface transport validation", () => {
  it("validates message-transport responses once without redundant client re-validation", async () => {
    let kindReads = 0;
    const value = {
      get kind() {
        kindReads += 1;
        return "assistant.side-query.dismissed";
      },
      queryId: "sq_1",
    };
    const event = {
      id: "evt_1",
      sequence: 1,
      type: "assistant.surface.command_completed" as const,
      command: SURFACE_COMMANDS.dismissSideQuery,
      at: 1_700_000_000_000,
    };

    const transport = createMessageSurfaceClientTransport({
      send: async () => ({
        ok: true,
        kind: "assistant.surface-transport.response",
        operation: "dispatchSurfaceCommand",
        value: {
          ok: true,
          command: SURFACE_COMMANDS.dismissSideQuery,
          value,
          event,
        },
      }),
      subscribe: () => () => {},
    });

    const client = createSurfaceClient(transport);
    const result = await client.dismissSideQuery({ queryId: "sq_1" });
    expect(result.ok).toBe(true);
    expect(kindReads).toBe(1);
  });

  it("still rejects malformed responses from unverified custom transports", async () => {
    const malformedTransport: SurfaceClientTransport = {
      descriptor: () => ({ kind: "invalid" }) as never,
      dispatchSurfaceCommand: async () =>
        ({
          ok: true,
          command: SURFACE_COMMANDS.dismissSideQuery,
          value: { kind: "wrong" },
          event: {
            id: "evt_bad",
            sequence: 1,
            type: "assistant.surface.command_completed",
            command: SURFACE_COMMANDS.dismissSideQuery,
            at: 1_700_000_000_000,
          },
        }) as never,
      readSurfaceEvents: () => ({ bad: true }) as never,
      subscribeSurfaceEvents: () => () => {},
    };

    const client = createSurfaceClient(malformedTransport);
    const descriptor = await client.descriptor();
    expect(descriptor.ok).toBe(false);
    const response = await client.dismissSideQuery({ queryId: "sq_1" });
    expect(response.ok).toBe(false);
    const events = await client.readSurfaceEvents();
    expect(events.ok).toBe(false);
  });
});
