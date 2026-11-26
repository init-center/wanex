export interface WanexDesktopOwnedLifecycle {
  readonly state: "open" | "closing" | "closed";
  close(): Promise<void>;
}

export interface WanexDesktopOwnedResourceClosers {
  readonly detach?: readonly (() => void)[];
  readonly renderer?: () => Promise<void>;
  readonly assistantLocations?: () => Promise<void>;
  readonly serverConnections?: () => Promise<void>;
  readonly assistant?: () => Promise<void>;
}

export async function closeWanexDesktopOwnedResources(
  closers: WanexDesktopOwnedResourceClosers,
): Promise<void> {
  const failures: unknown[] = [];
  for (const detach of closers.detach ?? []) {
    try {
      detach();
    } catch (error) {
      failures.push(error);
    }
  }
  const settle = async (close: (() => Promise<void>) | undefined) => {
    try {
      await close?.();
    } catch (error) {
      failures.push(error);
    }
  };
  await Promise.all([
    settle(closers.renderer),
    (async () => {
      // Location owners borrow connections. Release them first, even on failure.
      await settle(closers.assistantLocations);
      await settle(closers.serverConnections);
    })(),
    settle(closers.assistant),
  ]);
  if (failures.length === 1) throw failures[0];
  if (failures.length > 1) throw new AggregateError(failures, "Desktop resource cleanup failed");
}

export function shouldShutdownAfterWindowAllClosed(
  platform: NodeJS.Platform,
  state: WanexDesktopOwnedLifecycle["state"],
  trayKeepAlive = false,
): boolean {
  return platform !== "darwin" && state === "open" && !trayKeepAlive;
}

export function createWanexDesktopOwnedLifecycle(
  closeOwnedResources: () => Promise<void>,
): WanexDesktopOwnedLifecycle {
  let state: WanexDesktopOwnedLifecycle["state"] = "open";
  let closePromise: Promise<void> | undefined;
  return {
    get state() {
      return state;
    },
    async close() {
      if (closePromise !== undefined) return await closePromise;
      state = "closing";
      closePromise = Promise.resolve()
        .then(closeOwnedResources)
        .then(
          () => {
            state = "closed";
          },
          (error: unknown) => {
            state = "closed";
            throw error;
          },
        );
      return await closePromise;
    },
  };
}
