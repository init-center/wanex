import { Dialog } from "@base-ui/react/dialog";
import { useRef, useState, type ReactNode, type RefObject } from "react";
import { X } from "../icons/index.js";
import { usePortalContainer, PortalContainerProvider } from "./portal.js";
import { captureReturnFocus, resolveReturnFocus } from "../shared/active-layer.js";
import styles from "./editor-dialog.module.css";

/** Settings editors share a modal frame; their owners retain drafts and save guards. */
export function EditorDialog({ title, closeLabel, busy, onClose, initialFocus, returnFocus, children }: {
  readonly title: string;
  readonly closeLabel: string;
  readonly busy: boolean;
  readonly onClose: () => void;
  readonly initialFocus?: RefObject<HTMLElement | null>;
  readonly returnFocus?: RefObject<HTMLElement | null> | (() => HTMLElement | null | false);
  readonly children: ReactNode;
}) {
  const parent = usePortalContainer();
  const [container, setContainer] = useState<HTMLDivElement | null>(null);
  const lastControl = useRef<HTMLElement | null>(null);
  const [returnTarget] = useState(() => captureReturnFocus());
  return <Dialog.Root open onOpenChange={open => { if (!open && !busy) onClose(); }}>
    <Dialog.Portal container={parent}>
      <Dialog.Backdrop className={styles.backdrop}/>
      <Dialog.Viewport className={styles.viewport}>
        <Dialog.Popup ref={setContainer} className={styles.dialog} data-ui-editor-dialog
          initialFocus={() => initialFocus?.current ?? container?.querySelector<HTMLElement>('[role="radio"][aria-checked="true"], input:not([type="hidden"]):not([type="checkbox"]), textarea') ?? true}
          finalFocus={() => {
            const requested = typeof returnFocus === "function" ? returnFocus() : returnFocus?.current;
            if (requested === false) return false;
            return resolveReturnFocus(requested ?? returnTarget);
          }}
          onFocusCapture={event => {
            const target = event.target;
            if (target instanceof HTMLElement && target !== event.currentTarget &&
              target.closest('[role="dialog"], [role="alertdialog"]') === event.currentTarget)
              lastControl.current = target;
          }}
          onFocus={event => {
            if (event.target !== event.currentTarget) return;
            // A dismissed nested scope may finish restoring focus after a new
            // confirmation has opened. Keep that newer modal in charge.
            const nested = [...event.currentTarget.querySelectorAll<HTMLElement>('[role="alertdialog"], [role="dialog"]')]
              .reverse().find(node => node.closest('[inert], [hidden], [data-ending-style]') === null);
            if (nested) { nested.focus({ preventScroll: true }); return; }
            // Nested-scope cleanup can restore focus to this popup after its own
            // return target. Keep the editor's latest live control, without a timer.
            const target = lastControl.current;
            if (target?.isConnected && !target.matches(":disabled") && target.closest('[inert], [hidden]') === null)
              target.focus({ preventScroll: true });
          }}
          onKeyDown={event => {
            event.stopPropagation();
            if (event.key === "Escape" && !event.defaultPrevented) { event.preventDefault(); if (!busy) onClose(); }
          }}>
          <PortalContainerProvider value={container}>
            <header className={styles.header}><Dialog.Title>{title}</Dialog.Title>
              <button type="button" aria-label={closeLabel} disabled={busy} onClick={onClose}><X size={18}/></button>
            </header>
            <div className={styles.body} data-ui-editor-body>{children}</div>
          </PortalContainerProvider>
        </Dialog.Popup>
      </Dialog.Viewport>
    </Dialog.Portal>
  </Dialog.Root>;
}
