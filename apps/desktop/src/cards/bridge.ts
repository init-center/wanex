import type { CardProtocol, PopoutCardTarget } from "@wanex/assistant-ui/client";

export const DESKTOP_CARDS_IPC = {
  open: "wanex.desktop.cards.open",
  read: "wanex.desktop.cards.read",
  setAlwaysOnTop: "wanex.desktop.cards.setAlwaysOnTop",
  isPointerInside: "wanex.desktop.cards.isPointerInside",
  returnToApp: "wanex.desktop.cards.returnToApp",
  close: "wanex.desktop.cards.close",
  closeForSession: "wanex.desktop.cards.closeForSession",
} as const;

export const MAX_DESKTOP_CARD_POPOUTS = 6;
export const CARD_POPOUT_QUERY_PARAM = "wanexCardPopout";

export type DesktopCardPopoutTarget = PopoutCardTarget;

export interface DesktopCardPopoutState {
  readonly windowId: string;
  readonly target: DesktopCardPopoutTarget;
  readonly alwaysOnTop: boolean;
}

export interface DesktopCardsRendererBridge {
  openPopout(target: DesktopCardPopoutTarget): Promise<DesktopCardPopoutState>;
  readPopout(windowId: string): Promise<DesktopCardPopoutState | null>;
  setAlwaysOnTop(windowId: string, alwaysOnTop: boolean): Promise<DesktopCardPopoutState | null>;
  isPointerInside(windowId: string): Promise<boolean>;
  returnToApp(windowId: string): Promise<void>;
  closePopout(windowId: string): Promise<void>;
  closeForSession(sessionId: string): Promise<void>;
}

const VALID_PROTOCOLS = new Set<CardProtocol>(["a2ui", "mcp-app", "html-artifact"]);
const SHA256_RE = /^[a-f0-9]{64}$/;
const SAFE_ID_RE = /^[A-Za-z0-9._:@/-]{1,160}$/;

export function isDesktopCardPopoutTarget(value: unknown): value is DesktopCardPopoutTarget {
  if (!isPlainObject(value)) return false;
  if (typeof value.protocol !== "string" || !VALID_PROTOCOLS.has(value.protocol as CardProtocol)) {
    return false;
  }
  if (typeof value.sessionId !== "string" || !SAFE_ID_RE.test(value.sessionId)) return false;
  if (typeof value.resourceId !== "string" || !SAFE_ID_RE.test(value.resourceId)) return false;
  if (typeof value.sha256 !== "string" || !SHA256_RE.test(value.sha256)) return false;
  if (
    typeof value.sizeBytes !== "number" ||
    !Number.isSafeInteger(value.sizeBytes) ||
    value.sizeBytes <= 0 ||
    value.sizeBytes > 4 * 1024 * 1024
  ) {
    return false;
  }
  if (typeof value.kind !== "string" || value.kind.trim().length === 0 || value.kind.length > 32) {
    return false;
  }
  if (
    value.mediaType !== undefined &&
    (typeof value.mediaType !== "string" || value.mediaType.length === 0 || value.mediaType.length > 160)
  ) {
    return false;
  }
  if (typeof value.title !== "string" || value.title.trim().length === 0 || value.title.length > 200) {
    return false;
  }
  if (
    value.theme !== undefined &&
    value.theme !== "light" &&
    value.theme !== "dark" &&
    value.theme !== "system"
  ) {
    return false;
  }
  if (
    value.palette !== undefined &&
    (typeof value.palette !== "string" || !/^[a-z0-9-]{1,32}$/.test(value.palette))
  ) {
    return false;
  }
  return true;
}

export function isDesktopCardPopoutState(value: unknown): value is DesktopCardPopoutState {
  if (!isPlainObject(value)) return false;
  return (
    typeof value.windowId === "string" &&
    SAFE_ID_RE.test(value.windowId) &&
    typeof value.alwaysOnTop === "boolean" &&
    isDesktopCardPopoutTarget(value.target)
  );
}

export function isDesktopCardWindowId(value: unknown): value is string {
  return typeof value === "string" && SAFE_ID_RE.test(value);
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}
