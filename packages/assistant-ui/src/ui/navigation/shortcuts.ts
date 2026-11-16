import { useEffect, type RefObject } from "react";

function usesMeta(): boolean {
  return typeof window !== "undefined" && /Mac|iPhone|iPad/u.test(window.navigator.platform);
}

export function primaryModifierLabel(): string {
  return usesMeta() ? "⌘" : "Ctrl";
}

/** Scope navigation shortcuts to this app and leave dialogs and IME ownership intact. */
export function useNavigationShortcuts({ navigationRef, inactive, openSearch, startNew }: {
  readonly navigationRef: RefObject<HTMLElement | null>;
  readonly inactive: boolean;
  readonly openSearch: () => void;
  readonly startNew: () => void;
}): void {
  useEffect(() => {
    if (inactive) return;
    function handle(event: KeyboardEvent): void {
      if (event.defaultPrevented || event.repeat || event.isComposing || event.keyCode === 229 || event.altKey || event.shiftKey) return;
      if (!(usesMeta() ? event.metaKey && !event.ctrlKey : event.ctrlKey && !event.metaKey)) return;
      const target = event.target;
      const root = navigationRef.current?.closest("[data-ui-assistant-shell]");
      if (!(target instanceof Element) || !root?.contains(target)) return;
      if (target.closest('[role="dialog"], [role="alertdialog"], [role="menu"], [role="listbox"], [data-ui-settings-panel]')) return;
      if (event.key.toLowerCase() === "k") { event.preventDefault(); openSearch(); }
      else if (event.key.toLowerCase() === "n") { event.preventDefault(); startNew(); }
    }
    document.addEventListener("keydown", handle);
    return () => document.removeEventListener("keydown", handle);
  }, [navigationRef, inactive, openSearch, startNew]);
}
