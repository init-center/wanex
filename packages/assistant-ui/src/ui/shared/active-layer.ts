const ACTIVE_DIALOG_SELECTOR = '[role="dialog"], [role="alertdialog"]';
const BLOCKING_LAYER_SELECTOR =
  '[role="dialog"], [role="alertdialog"], [data-ui-settings-panel]';
const PASSIVE_SCROLL_SURFACE_SELECTOR =
  "[data-ui-conversation-timeline], [data-ui-team-timeline]";

/**
 * Detects whether an open, interactive layered surface (dialog, alertdialog,
 * or settings panel) is currently active inside `scope`.
 *
 * Keep-mounted closed portals (`[hidden]`, `[inert]`, `[data-closed]`) remain
 * in the DOM for stable input registration and must not block keyboard
 * shortcuts or summon focus placement.
 */
export function hasActiveBlockingLayer(
  scope: ParentNode,
  options?: {
    readonly includeSettings?: boolean;
    readonly excludeSelector?: string;
  },
): boolean {
  const selector =
    options?.includeSettings === false ? ACTIVE_DIALOG_SELECTOR : BLOCKING_LAYER_SELECTOR;
  for (const node of scope.querySelectorAll(selector)) {
    if (options?.excludeSelector !== undefined && node.matches(options.excludeSelector)) {
      continue;
    }
    if (node.closest("[hidden], [inert], [data-closed]") !== null) {
      continue;
    }
    return true;
  }
  return false;
}

/**
 * Captures the currently focused control so an overlay can restore focus on
 * dismiss. Excludes document roots (`body`, `html`) — returning `body` to Base
 * UI `finalFocus` triggers `getFirstTabbableElement(body)` and jumps focus onto
 * an unrelated first tabbable button — and excludes pointer-clicked passive
 * reading viewports (`:focus-visible` false) so `Escape` does not flash a
 * keyboard focus rectangle around the whole conversation pane.
 */
export function captureReturnFocus(
  doc: Document | null | undefined = typeof document === "undefined" ? null : document,
): HTMLElement | null {
  const active = doc?.activeElement;
  if (!(active instanceof HTMLElement)) return null;
  if (active === doc?.body || active === doc?.documentElement) return null;
  if (active.matches(PASSIVE_SCROLL_SURFACE_SELECTOR) && !matchesFocusVisible(active)) {
    return null;
  }
  return active;
}

/**
 * Validates a return-focus target for Base UI `finalFocus` or manual focus
 * restoration. Returns `false` when no live, enabled, non-document-root control
 * should receive focus.
 */
export function resolveReturnFocus(
  target: HTMLElement | null | undefined | false,
  options?: { readonly requireInteractive?: boolean },
): HTMLElement | false {
  if (!target) return false;
  const doc = target.ownerDocument;
  if (target === doc.body || target === doc.documentElement) return false;
  if (!target.isConnected) return false;
  if (
    options?.requireInteractive !== false &&
    (target.matches(":disabled") || target.closest("[inert], [hidden]") !== null)
  ) {
    return false;
  }
  return target;
}

function matchesFocusVisible(element: HTMLElement): boolean {
  try {
    return element.matches(":focus-visible");
  } catch {
    return false;
  }
}
