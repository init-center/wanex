import settingsStyles from "./styles.module.css";
import { AlertDialog } from "@base-ui/react/alert-dialog";
import { useCallback, useLayoutEffect, useRef, type ReactElement, type RefObject } from "react";
import { usePortalContainer } from "../primitives/portal.js";
import { resolveReturnFocus } from "../shared/active-layer.js";

export const Title = AlertDialog.Title;
export const Description = AlertDialog.Description;

export function SettingsSubdialog({
  children, busy, isBusy, initialFocus, returnFocus, fallbackFocus, settledFocus, cancel,
}: {
  readonly children: ReactElement;
  readonly busy: boolean;
  readonly isBusy: () => boolean;
  readonly initialFocus: RefObject<HTMLButtonElement | null>;
  readonly returnFocus: RefObject<HTMLElement | null>;
  readonly fallbackFocus?: RefObject<HTMLElement | null>;
  readonly settledFocus?: RefObject<HTMLButtonElement | null>;
  readonly cancel: () => void | Promise<void>;
}): ReactElement {
  const content = useRef<HTMLElement | null>(null);
  const portalContainer = usePortalContainer();
  const pendingFocus = useRef<HTMLElement | null>(null);
  const currentBusy = useRef(busy); currentBusy.current = busy;
  const mountContent = useCallback((node: HTMLElement | null) => {
    const mounted = node !== null && content.current !== node;
    content.current = node;
    // Own the keyboard as soon as the portal is committed. A second Escape
    // must not reach the underlying editor while deferred initial focus runs.
    if (mounted) (currentBusy.current ? node : initialFocus.current ?? node).focus({ preventScroll: true });
  }, [initialFocus]);
  useLayoutEffect(() => {
    if (busy) {
      pendingFocus.current = document.activeElement instanceof HTMLElement ? document.activeElement : null;
      content.current?.focus();
    } else if (pendingFocus.current !== null) {
      focus(settledFocus?.current ?? pendingFocus.current, initialFocus.current);
      pendingFocus.current = null;
    }
  }, [busy, initialFocus, settledFocus]);

  return (
    <AlertDialog.Root open onOpenChange={(open) => { if (!open && !isBusy()) void cancel(); }}>
      <AlertDialog.Portal container={portalContainer}>
        <AlertDialog.Viewport
          className={settingsStyles["settings-subdialog-layer"]}
          data-ui-settings-subdialog
          onPointerDown={(event) => {
            // AlertDialog prevents dismissal, not the browser's focus reset on
            // a non-focusable backdrop. Keep focus inside the active modal.
            if (event.target === event.currentTarget) event.preventDefault();
          }}
          onKeyDown={(event) => {
            event.stopPropagation();
            if (event.key !== "Escape") return;
            if (!event.defaultPrevented && !isBusy()) void cancel();
            event.preventDefault();
          }}
        >
          <AlertDialog.Popup
            render={children}
            ref={mountContent}
            aria-modal="true"
            aria-busy={busy}
            initialFocus={initialFocus}
            finalFocus={() =>
              resolveReturnFocus(returnFocus.current, { requireInteractive: false }) ||
              resolveReturnFocus(fallbackFocus?.current, { requireInteractive: false })
            }
            onKeyDownCapture={(event) => {
            if (event.key !== "Escape") return;
              event.preventDefault();
              event.stopPropagation();
              if (!isBusy()) void cancel();
            }}
          />
        </AlertDialog.Viewport>
      </AlertDialog.Portal>
    </AlertDialog.Root>
  );
}

function focus(target: HTMLElement | null, fallback: HTMLElement | null | undefined): void {
  const available = (value: HTMLElement | null | undefined): value is HTMLElement =>
    value?.isConnected === true && !value.matches(":disabled") && value.closest("[inert]") === null;
  if (available(target)) target.focus();
  else if (available(fallback)) fallback.focus();
}
