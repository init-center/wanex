import { useEffect, type RefObject } from "react";
import { hasActiveBlockingLayer } from "../shared/active-layer.js";

function usesMeta(): boolean {
  return typeof window !== "undefined" && /Mac|iPhone|iPad/u.test(window.navigator.platform);
}

export function primaryModifierLabel(): string {
  return usesMeta() ? "⌘" : "Ctrl";
}

export function formatShortcut(
  key: string,
  options?: {
    readonly shift?: boolean;
    readonly mac?: boolean;
  },
): string {
  const isMac = options?.mac ?? usesMeta();
  const shift = options?.shift === true;
  if (isMac) {
    return `⌘${shift ? "⇧" : ""}${key}`;
  }
  return `Ctrl+${shift ? "Shift+" : ""}${key}`;
}

/** Scope navigation shortcuts to this app and leave dialogs and IME ownership intact. */
export function useNavigationShortcuts({
  navigationRef,
  inactive,
  openSearch,
  startNew,
  toggleSidebar,
  openSettings,
  toggleWorkbench,
  openFind,
  openShortcuts,
  navigateBack,
  navigateForward,
}: {
  readonly navigationRef: RefObject<HTMLElement | null>;
  readonly inactive: boolean;
  readonly openSearch: () => void;
  readonly startNew: () => void;
  readonly toggleSidebar?: () => void;
  readonly openSettings?: () => void;
  readonly toggleWorkbench?: () => void;
  readonly openFind?: () => void;
  readonly openShortcuts?: () => void;
  readonly navigateBack?: () => void;
  readonly navigateForward?: () => void;
}): void {
  useEffect(() => {
    if (inactive) return;
    function handle(event: KeyboardEvent): void {
      if (event.defaultPrevented || event.repeat || event.isComposing || event.keyCode === 229) return;
      const target = event.target;
      const root = navigationRef.current?.closest("[data-ui-assistant-shell]");
      if (!root) return;
      const elementTarget = target instanceof Element ? target : null;
      const insideRoot = elementTarget !== null && root.contains(elementTarget);
      const onDocumentSurface =
        !insideRoot &&
        (target === root.ownerDocument ||
          target === root.ownerDocument.body ||
          target === root.ownerDocument.documentElement ||
          (elementTarget !== null && elementTarget.contains(root))) &&
        root.ownerDocument.querySelectorAll("[data-ui-assistant-shell]").length === 1;
      if (!insideRoot && !onDocumentSurface) return;
      if (
        elementTarget?.closest(
          '[role="dialog"]:not([data-ui-session-drawer]), [role="alertdialog"], [role="menu"], [role="listbox"], [data-ui-settings-panel]',
        ) ||
        hasActiveBlockingLayer(root, { excludeSelector: "[data-ui-session-drawer]" })
      ) {
        return;
      }
      const inSessionDrawer =
        elementTarget?.closest('[data-ui-session-drawer][role="dialog"]') !== null;

      const isMac = usesMeta();
      const editable =
        elementTarget?.closest(
          'input, textarea, select, [contenteditable="true"], [data-ui-terminal]',
        ) !== null;
      if (!isMac && !inSessionDrawer && event.altKey && !event.ctrlKey && !event.metaKey && !event.shiftKey && !editable) {
        if (event.key === "ArrowLeft" && navigateBack) { event.preventDefault(); navigateBack(); return; }
        if (event.key === "ArrowRight" && navigateForward) { event.preventDefault(); navigateForward(); return; }
      }

      if (event.altKey || event.shiftKey) return;
      if (!(isMac ? event.metaKey && !event.ctrlKey : event.ctrlKey && !event.metaKey)) return;
      const key = event.key.toLowerCase();
      if (key === "k") { event.preventDefault(); openSearch(); }
      else if (key === "n") { event.preventDefault(); startNew(); }
      else if (key === "," && openSettings) { event.preventDefault(); openSettings(); }
      else if (key === "/" && openShortcuts) { event.preventDefault(); openShortcuts(); }
      else if (inSessionDrawer) return;
      else if (key === "b" && toggleSidebar) { event.preventDefault(); toggleSidebar(); }
      else if (key === "j" && toggleWorkbench) { event.preventDefault(); toggleWorkbench(); }
      else if (key === "f" && openFind && !elementTarget?.closest("[data-ui-terminal]")) { event.preventDefault(); openFind(); }
      else if (key === "[" && navigateBack && !elementTarget?.closest("[data-ui-terminal]")) { event.preventDefault(); navigateBack(); }
      else if (key === "]" && navigateForward && !elementTarget?.closest("[data-ui-terminal]")) { event.preventDefault(); navigateForward(); }
    }
    document.addEventListener("keydown", handle);
    return () => document.removeEventListener("keydown", handle);
  }, [
    navigationRef,
    inactive,
    openSearch,
    startNew,
    toggleSidebar,
    openSettings,
    toggleWorkbench,
    openFind,
    openShortcuts,
    navigateBack,
    navigateForward,
  ]);
}
