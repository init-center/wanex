import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type MouseEvent as ReactMouseEvent,
  type PointerEvent as ReactPointerEvent,
} from "react";
import type { AppLocale } from "@wanex/assistant-ui/localization";
import type {
  DesktopRegionCaptureFrame,
  DesktopRegionCaptureRect,
  DesktopRegionCaptureRendererBridge,
} from "../../quick-ask/bridge.js";

interface DragState {
  readonly startX: number;
  readonly startY: number;
  readonly currentX: number;
  readonly currentY: number;
}

function rectFromDrag(drag: DragState | null): DesktopRegionCaptureRect | null {
  if (drag === null) return null;
  const x = Math.min(drag.startX, drag.currentX);
  const y = Math.min(drag.startY, drag.currentY);
  const width = Math.abs(drag.currentX - drag.startX);
  const height = Math.abs(drag.currentY - drag.startY);
  return { x, y, width, height };
}

export function RegionCaptureView(props: {
  readonly bridge: DesktopRegionCaptureRendererBridge;
  readonly locale: AppLocale;
}) {
  const { bridge, locale } = props;
  const [frame, setFrame] = useState<DesktopRegionCaptureFrame | null>(null);
  const [drag, setDrag] = useState<DragState | null>(null);
  const submittedRef = useRef(false);

  const finish = useCallback(
    (selection: DesktopRegionCaptureRect | null) => {
      if (submittedRef.current) return;
      submittedRef.current = true;
      void bridge.complete(selection);
    },
    [bridge],
  );

  useEffect(() => {
    let active = true;
    void bridge
      .readFrame()
      .then((loaded) => {
        if (!active) return;
        if (loaded === null) {
          finish(null);
          return;
        }
        setFrame(loaded);
      })
      .catch(() => {
        if (active) finish(null);
      });
    return () => {
      active = false;
    };
  }, [bridge, finish]);

  const previewUrl = useMemo(() => {
    if (frame === null) return undefined;
    const copy = new Uint8Array(frame.bytes.byteLength);
    copy.set(frame.bytes);
    return URL.createObjectURL(new Blob([copy], { type: "image/png" }));
  }, [frame]);

  useEffect(() => {
    return () => {
      if (previewUrl !== undefined) URL.revokeObjectURL(previewUrl);
    };
  }, [previewUrl]);

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        event.preventDefault();
        finish(null);
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [finish]);

  const selection = rectFromDrag(drag);
  const hint =
    locale === "zh-CN"
      ? "拖动框选截屏区域 · Esc 或右键取消"
      : "Drag to capture a region · Esc or right-click to cancel";

  const onPointerDown = (event: ReactPointerEvent<HTMLDivElement>) => {
    if (event.button !== 0) {
      event.preventDefault();
      finish(null);
      return;
    }
    event.currentTarget.setPointerCapture(event.pointerId);
    setDrag({
      startX: event.clientX,
      startY: event.clientY,
      currentX: event.clientX,
      currentY: event.clientY,
    });
  };

  const onPointerMove = (event: ReactPointerEvent<HTMLDivElement>) => {
    if (drag === null) return;
    setDrag({
      ...drag,
      currentX: event.clientX,
      currentY: event.clientY,
    });
  };

  const onPointerUp = (event: ReactPointerEvent<HTMLDivElement>) => {
    if (drag === null) return;
    const finalRect = rectFromDrag({
      ...drag,
      currentX: event.clientX,
      currentY: event.clientY,
    });
    setDrag(null);
    finish(finalRect !== null && finalRect.width >= 6 && finalRect.height >= 6 ? finalRect : null);
  };

  const onContextMenu = (event: ReactMouseEvent<HTMLDivElement>) => {
    event.preventDefault();
    finish(null);
  };

  return (
    <div
      data-ui-region-capture
      onPointerDown={onPointerDown}
      onPointerMove={onPointerMove}
      onPointerUp={onPointerUp}
      onContextMenu={onContextMenu}
      style={{
        position: "fixed",
        inset: 0,
        overflow: "hidden",
        cursor: "crosshair",
        userSelect: "none",
        backgroundColor: "#0c0d0f",
      }}
    >
      {previewUrl !== undefined ? (
        <img
          src={previewUrl}
          alt=""
          draggable={false}
          style={{
            position: "fixed",
            inset: 0,
            width: "100%",
            height: "100%",
            objectFit: "fill",
            pointerEvents: "none",
          }}
        />
      ) : null}

      {selection === null || selection.width < 2 || selection.height < 2 ? (
        <div
          style={{
            position: "fixed",
            inset: 0,
            backgroundColor: "rgba(12, 13, 15, 0.36)",
            pointerEvents: "none",
          }}
        />
      ) : (
        <>
          <div
            style={{
              position: "fixed",
              left: 0,
              top: 0,
              right: 0,
              height: `${selection.y}px`,
              backgroundColor: "rgba(12, 13, 15, 0.42)",
              pointerEvents: "none",
            }}
          />
          <div
            style={{
              position: "fixed",
              left: 0,
              top: `${selection.y}px`,
              width: `${selection.x}px`,
              height: `${selection.height}px`,
              backgroundColor: "rgba(12, 13, 15, 0.42)",
              pointerEvents: "none",
            }}
          />
          <div
            style={{
              position: "fixed",
              left: `${selection.x + selection.width}px`,
              top: `${selection.y}px`,
              right: 0,
              height: `${selection.height}px`,
              backgroundColor: "rgba(12, 13, 15, 0.42)",
              pointerEvents: "none",
            }}
          />
          <div
            style={{
              position: "fixed",
              left: 0,
              top: `${selection.y + selection.height}px`,
              right: 0,
              bottom: 0,
              backgroundColor: "rgba(12, 13, 15, 0.42)",
              pointerEvents: "none",
            }}
          />
          <div
            style={{
              position: "fixed",
              left: `${selection.x}px`,
              top: `${selection.y}px`,
              width: `${selection.width}px`,
              height: `${selection.height}px`,
              border: "1.5px solid #ffffff",
              boxShadow: "0 0 0 1px rgba(12, 13, 15, 0.65)",
              pointerEvents: "none",
              boxSizing: "border-box",
            }}
          />
          <div
            style={{
              position: "fixed",
              left: `${Math.max(8, selection.x)}px`,
              top: `${selection.y > 32 ? selection.y - 28 : selection.y + 8}px`,
              padding: "3px 8px",
              borderRadius: "6px",
              backgroundColor: "rgba(12, 13, 15, 0.82)",
              color: "#f5f5f4",
              fontSize: "12px",
              fontFamily: "ui-monospace, SFMono-Regular, Menlo, Consolas, monospace",
              pointerEvents: "none",
            }}
          >
            {Math.round(selection.width)} × {Math.round(selection.height)}
          </div>
        </>
      )}

      {drag === null ? (
        <div
          style={{
            position: "fixed",
            top: "20px",
            left: "50%",
            transform: "translateX(-50%)",
            padding: "8px 14px",
            borderRadius: "999px",
            backgroundColor: "rgba(12, 13, 15, 0.82)",
            color: "#f5f5f4",
            fontSize: "13px",
            fontWeight: 500,
            letterSpacing: "0.01em",
            boxShadow: "0 4px 16px rgba(0, 0, 0, 0.28)",
            pointerEvents: "none",
          }}
        >
          {hint}
        </div>
      ) : null}
    </div>
  );
}
