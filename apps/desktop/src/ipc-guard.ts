export interface IpcSenderEvent {
  readonly sender: unknown;
  readonly senderFrame?: unknown;
}

export interface OwnedWebContentsLike {
  readonly mainFrame?: unknown;
}

export interface OwnedIpcWindow {
  readonly webContents: unknown;
  isDestroyed(): boolean;
}

export function isOwnedMainFrameWebContents(
  webContents: unknown,
  event: IpcSenderEvent,
): boolean {
  if (webContents === undefined || event.sender !== webContents) {
    return false;
  }
  if (typeof webContents === "object" && webContents !== null && "mainFrame" in webContents) {
    const mainFrame = (webContents as OwnedWebContentsLike).mainFrame;
    return mainFrame !== undefined && mainFrame !== null && event.senderFrame === mainFrame;
  }
  return true;
}

export function isOwnedMainFrame(
  owner: OwnedIpcWindow | undefined,
  event: IpcSenderEvent,
): owner is OwnedIpcWindow {
  return (
    owner !== undefined &&
    !owner.isDestroyed() &&
    isOwnedMainFrameWebContents(owner.webContents, event)
  );
}

export function assertOwnedMainFrame<T extends OwnedIpcWindow>(
  owner: T | undefined,
  event: IpcSenderEvent,
  message: string,
): asserts owner is T {
  if (!isOwnedMainFrame(owner, event)) {
    throw new Error(message);
  }
}
