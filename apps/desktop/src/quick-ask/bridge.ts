export const QUICK_ASK_QUERY_PARAM = "wanexQuickAsk";
export const REGION_CAPTURE_QUERY_PARAM = "wanexRegionCapture";

export const QUICK_ASK_DEFAULT_WIDTH = 620;
export const QUICK_ASK_MIN_HEIGHT = 104;
export const QUICK_ASK_MAX_HEIGHT = 560;
export const QUICK_ASK_VERTICAL_RATIO = 0.24;
export const QUICK_ASK_SCREEN_MARGIN = 16;

export interface QuickAskDisplayWorkArea {
  readonly id: number;
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
}

export interface QuickAskCustomPosition {
  readonly displayId: number;
  readonly x: number;
  readonly y: number;
}

export interface QuickAskAnchorBounds {
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
}

export function resolveQuickAskBounds(options: {
  readonly display: QuickAskDisplayWorkArea;
  readonly currentHeight: number;
  readonly customPosition?: QuickAskCustomPosition;
  readonly anchorBounds?: QuickAskAnchorBounds;
}): { readonly x: number; readonly y: number; readonly width: number; readonly height: number } {
  const { display, customPosition, anchorBounds } = options;
  const width = Math.min(
    QUICK_ASK_DEFAULT_WIDTH,
    Math.max(360, display.width - QUICK_ASK_SCREEN_MARGIN * 2),
  );
  const height = Math.min(
    clampQuickAskHeight(options.currentHeight),
    Math.max(QUICK_ASK_MIN_HEIGHT, display.height - QUICK_ASK_SCREEN_MARGIN * 2),
  );
  const minX = display.x + QUICK_ASK_SCREEN_MARGIN;
  const maxX = Math.max(minX, display.x + display.width - width - QUICK_ASK_SCREEN_MARGIN);
  const minY = display.y + QUICK_ASK_SCREEN_MARGIN;
  const maxY = Math.max(minY, display.y + display.height - height - QUICK_ASK_SCREEN_MARGIN);

  if (customPosition !== undefined && customPosition.displayId === display.id) {
    return {
      x: Math.max(minX, Math.min(maxX, Math.round(customPosition.x))),
      y: Math.max(minY, Math.min(maxY, Math.round(customPosition.y))),
      width,
      height,
    };
  }

  const frame = anchorBounds ?? display;
  const centeredX = frame.x + Math.round((frame.width - width) / 2);
  const goldenY = frame.y + Math.round(frame.height * QUICK_ASK_VERTICAL_RATIO);
  return {
    x: Math.max(minX, Math.min(maxX, centeredX)),
    y: Math.max(minY, Math.min(maxY, goldenY)),
    width,
    height,
  };
}

export const DESKTOP_QUICK_ASK_IPC = {
  captureRegion: "wanex.desktop.quickAsk.captureRegion",
  openScreenPermissionSettings: "wanex.desktop.quickAsk.openScreenPermissionSettings",
  toggle: "wanex.desktop.quickAsk.toggle",
  hide: "wanex.desktop.quickAsk.hide",
  resize: "wanex.desktop.quickAsk.resize",
  openInMainWindow: "wanex.desktop.quickAsk.openInMainWindow",
  consumePendingCapture: "wanex.desktop.quickAsk.consumePendingCapture",
  pendingCaptureEvent: "wanex.desktop.quickAsk.pendingCapture",
  openSessionEvent: "wanex.desktop.quickAsk.openSession",
} as const;

export type DesktopScreenCaptureResult =
  | {
      readonly kind: "captured";
      readonly bytes: Uint8Array;
      readonly mediaType: "image/png";
      readonly filename: string;
    }
  | { readonly kind: "cancelled" }
  | { readonly kind: "permission_denied"; readonly message: string }
  | { readonly kind: "failed"; readonly message: string };

export type DesktopQuickAskPendingPayload = Exclude<
  DesktopScreenCaptureResult,
  { readonly kind: "cancelled" }
>;

export interface DesktopQuickAskRendererBridge {
  captureRegion(): Promise<DesktopScreenCaptureResult>;
  openScreenPermissionSettings(): Promise<void>;
  toggle(): Promise<void>;
  hide(): Promise<void>;
  resize(height: number): Promise<void>;
  openInMainWindow(sessionId?: string): Promise<void>;
  consumePendingCapture(): Promise<DesktopQuickAskPendingPayload | null>;
  subscribePendingCapture(listener: (payload: DesktopQuickAskPendingPayload) => void): () => void;
  subscribeOpenSession(listener: (sessionId?: string) => void): () => void;
}

export function clampQuickAskHeight(height: number): number {
  if (!Number.isFinite(height)) return QUICK_ASK_MIN_HEIGHT;
  return Math.max(QUICK_ASK_MIN_HEIGHT, Math.min(QUICK_ASK_MAX_HEIGHT, Math.ceil(height)));
}

export const DESKTOP_REGION_CAPTURE_IPC = {
  readFrame: "wanex.desktop.regionCapture.readFrame",
  complete: "wanex.desktop.regionCapture.complete",
} as const;

export interface DesktopRegionCaptureRect {
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
}

export interface DesktopRegionCaptureFrame {
  readonly bytes: Uint8Array;
  readonly width: number;
  readonly height: number;
  readonly scaleFactor: number;
}

export interface DesktopRegionCaptureRendererBridge {
  readFrame(): Promise<DesktopRegionCaptureFrame | null>;
  complete(selection: DesktopRegionCaptureRect | null): Promise<void>;
}
