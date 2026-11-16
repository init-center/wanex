/** UI-only playback. One observer and listener set per borrowed document. */
export type AvatarMotion = "static" | "interactive" | "preview" | "working";
interface Entry {
  readonly node: HTMLSpanElement;
  visible: boolean;
  previewPending: boolean;
}
interface Controller {
  add(node: HTMLSpanElement, mode: Exclude<AvatarMotion, "static">): () => void;
}
const controllers = new WeakMap<Document, Controller>();

function createController(document: Document): Controller {
  const view = document.defaultView!;
  const entries = new Map<HTMLSpanElement, Entry>();
  const reduced = view.matchMedia("(prefers-reduced-motion: reduce)");
  const eligible = (entry: Entry): boolean =>
    entry.visible &&
    !document.hidden &&
    !reduced.matches &&
    entry.node.isConnected &&
    !entry.node.closest('[hidden],[inert],[data-motion="reduce"]');
  const cancel = (entry: Entry): void => {
    entry.node.removeAttribute("data-ui-avatar-greeting");
    entry.previewPending = false;
  };
  const play = (entry: Entry): void => {
    if (eligible(entry) && entry.node.dataset.uiAvatarMotion !== "working" && !entry.node.hasAttribute("data-ui-avatar-greeting")) {
      entry.node.setAttribute("data-ui-avatar-greeting", "");
    }
  };
  const sync = (entry: Entry): void => {
    const allowed = eligible(entry);
    entry.node.toggleAttribute("data-ui-avatar-paused", !allowed);
    if (!allowed) {
      // Offscreen previews may wait for their first intersection, but never queue
      // a new gesture when returning from background/reduced-motion or interruption.
      if (document.hidden || reduced.matches || entry.node.closest('[data-motion="reduce"]') || entry.node.hasAttribute("data-ui-avatar-greeting"))
        cancel(entry);
    } else if (entry.previewPending) {
      entry.previewPending = false;
      play(entry);
    }
  };
  const observer =
    typeof view.IntersectionObserver === "function"
      ? new view.IntersectionObserver((records) => {
          for (const record of records) {
            const entry = entries.get(record.target as HTMLSpanElement);
            if (entry) {
              entry.visible = record.isIntersecting;
              sync(entry);
            }
          }
        })
      : undefined;
  const refresh = (): void => {
    entries.forEach(sync);
  };
  const interact = (event: Event): void => {
    if (
      !(event.target instanceof view.Element) ||
      (event instanceof view.PointerEvent && event.pointerType === "touch")
    )
      return;
    // A pointed portrait owns its gesture even inside an overlapping stack.
    // The existing control greets its first portrait on label/keyboard entry.
    const owner = event.target.closest("[data-ui-avatar]") ?? event.target.closest(
      "[data-ui-avatar-greets],button,a[href],[role='button'],[role='radio'],[role='option'],[role='menuitem'],[role='menuitemradio'],label",
    );
    if (!owner || owner.closest(":disabled,[aria-disabled='true'],[inert]"))
      return;
    const label = owner.closest("label");
    if (label?.control?.matches(":disabled")) return;
    if (
      event.type === "pointerover" &&
      event instanceof view.PointerEvent &&
      event.relatedTarget instanceof view.Node &&
      owner.contains(event.relatedTarget)
    )
      return;
    if (event.type === "focusin" && !event.target.matches(":focus-visible")) return;
    const node = owner.matches("[data-ui-avatar]") ? owner as HTMLSpanElement : owner.querySelector<HTMLSpanElement>("[data-ui-avatar]");
    if (!node || node.closest(":disabled,[aria-disabled='true']")) return;
    const entry = entries.get(node);
    if (entry) play(entry);
  };
  const finish = (event: AnimationEvent): void => {
    if (!(event.target instanceof view.Element)) return;
    const node = event.target.closest<HTMLSpanElement>("[data-ui-avatar]");
    if (
      !node ||
      node.querySelector(":scope > svg > g") !== event.target ||
      !node.hasAttribute("data-ui-avatar-greeting")
    )
      return;
    node.removeAttribute("data-ui-avatar-greeting");
  };
  document.addEventListener("visibilitychange", refresh);
  reduced.addEventListener("change", refresh);
  // One observer per borrowed document; only appearance roots can change the
  // explicit preference. SVG playback attributes must not retrigger this work.
  const appearance = new view.MutationObserver(records => {
    if (records.some(record => record.attributeName === "data-motion")) refresh();
  });
  appearance.observe(document.documentElement, { subtree: true, attributes: true, attributeFilter: ["data-motion"] });
  document.addEventListener("pointerover", interact);
  document.addEventListener("focusin", interact);
  document.addEventListener("animationend", finish);
  return {
    add(node, mode) {
      const entry: Entry = {
        node,
        visible: !observer,
        previewPending: mode === "preview" && !document.hidden && !reduced.matches,
      };
      entries.set(node, entry);
      observer?.observe(node);
      sync(entry);
      return () => {
        observer?.unobserve(node);
        entries.delete(node);
        node.removeAttribute("data-ui-avatar-paused");
        node.removeAttribute("data-ui-avatar-greeting");
        if (entries.size === 0) {
          observer?.disconnect();
          appearance.disconnect();
          document.removeEventListener("visibilitychange", refresh);
          reduced.removeEventListener("change", refresh);
          document.removeEventListener("pointerover", interact);
          document.removeEventListener("focusin", interact);
          document.removeEventListener("animationend", finish);
          controllers.delete(document);
        }
      };
    },
  };
}

export function observeAvatarMotion(
  node: HTMLSpanElement,
  mode: Exclude<AvatarMotion, "static">,
): () => void {
  const document = node.ownerDocument;
  let controller = controllers.get(document);
  if (!controller) {
    controller = createController(document);
    controllers.set(document, controller);
  }
  return controller.add(node, mode);
}
