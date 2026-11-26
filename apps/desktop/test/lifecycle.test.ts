import { describe, expect, it } from "vite-plus/test";
import {
  closeWanexDesktopOwnedResources,
  createWanexDesktopOwnedLifecycle,
  shouldShutdownAfterWindowAllClosed,
} from "../src/lifecycle.js";

describe("desktop lifecycle", () => {
  it("closes the Assistant and Server owners once", async () => {
    const calls: string[] = [];
    const lifecycle = createWanexDesktopOwnedLifecycle(async () => {
      await closeWanexDesktopOwnedResources({
        assistant: async () => {
          calls.push("assistant");
        },
        serverConnections: async () => {
          calls.push("server");
        },
      });
    });

    await Promise.all([lifecycle.close(), lifecycle.close()]);

    expect(lifecycle.state).toBe("closed");
    expect(calls.sort()).toEqual(["assistant", "server"]);
  });

  it("shuts down non-macOS windows when the lifecycle is open", () => {
    expect(shouldShutdownAfterWindowAllClosed("darwin", "open")).toBe(false);
    expect(shouldShutdownAfterWindowAllClosed("win32", "open")).toBe(true);
    expect(shouldShutdownAfterWindowAllClosed("linux", "closed")).toBe(false);
  });

  it("joins the renderer and all backend closers even when one fails", async () => {
    const calls: string[] = [];
    const failure = new Error("development renderer close failed");
    await expect(
      closeWanexDesktopOwnedResources({
        renderer: async () => {
          calls.push("renderer");
          throw failure;
        },
        assistant: async () => {
          await Promise.resolve();
          calls.push("assistant");
        },
        serverConnections: async () => {
          calls.push("server");
        },
      }),
    ).rejects.toBe(failure);
    expect(calls.sort()).toEqual(["assistant", "renderer", "server"]);
  });
});

it("continues synchronous detach failures and waits for ordered and independent owners", async () => {
  const calls: string[] = [];
  const detachError = new Error("detach failed"),
    locationError = new Error("location failed");
  await expect(
    closeWanexDesktopOwnedResources({
      detach: [
        () => {
          calls.push("detach-1");
          throw detachError;
        },
        () => {
          calls.push("detach-2");
        },
      ],
      renderer: () => {
        calls.push("renderer");
        throw new Error("renderer failed synchronously");
      },
      assistantLocations: async () => {
        await Promise.resolve();
        calls.push("locations");
        throw locationError;
      },
      serverConnections: async () => {
        calls.push("connections");
      },
      assistant: async () => {
        await Promise.resolve();
        calls.push("assistant");
      },
    }),
  ).rejects.toMatchObject({ errors: expect.arrayContaining([detachError, locationError]) });
  expect(calls.slice(0, 2)).toEqual(["detach-1", "detach-2"]);
  expect(calls).toHaveLength(6);
  expect(calls.indexOf("connections")).toBeGreaterThan(calls.indexOf("locations"));
});

it("settles a synchronous lifecycle failure once across repeated close requests", async () => {
  let count = 0;
  const failure = new Error("sync failure");
  const lifecycle = createWanexDesktopOwnedLifecycle(() => {
    count++;
    throw failure;
  });
  const results = await Promise.allSettled([lifecycle.close(), lifecycle.close()]);
  expect(results).toEqual([
    { status: "rejected", reason: failure },
    { status: "rejected", reason: failure },
  ]);
  await expect(lifecycle.close()).rejects.toBe(failure);
  expect(count).toBe(1);
  expect(lifecycle.state).toBe("closed");
});
