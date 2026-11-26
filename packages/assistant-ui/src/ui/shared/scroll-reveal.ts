const SCROLL_IDLE_MS = 750;

interface ScrollRevealController {
  refCount: number;
  detach: () => void;
}

const controllers = new WeakMap<Document, ScrollRevealController>();

/**
 * Marks scrolling containers with `data-scrolling="true"` strictly while scrolling
 * (zero polling when idle) so rest-hidden Lunar scrollbars reveal on trackpad,
 * wheel, touch, and keyboard scroll even without pointer hover.
 *
 * Ref-counted per Document so overlapping installers (e.g. Desktop renderer
 * bootstrap + mounted AppView) share one passive capture listener cleanly.
 */
export function installScrollReveal(target: Document = document): () => void {
  let controller = controllers.get(target);
  if (!controller) {
    const timers = new WeakMap<HTMLElement, ReturnType<typeof setTimeout>>();
    const active = new Set<HTMLElement>();

    const onScroll = (event: Event): void => {
      const node =
        event.target === target
          ? target.documentElement
          : event.target instanceof HTMLElement
            ? event.target
            : null;
      if (!node) return;
      if (node.dataset.scrolling !== "true") {
        node.dataset.scrolling = "true";
        active.add(node);
      }
      const previous = timers.get(node);
      if (previous !== undefined) clearTimeout(previous);
      timers.set(
        node,
        setTimeout(() => {
          timers.delete(node);
          active.delete(node);
          delete node.dataset.scrolling;
        }, SCROLL_IDLE_MS),
      );
    };

    target.addEventListener("scroll", onScroll, { capture: true, passive: true });
    controller = {
      refCount: 0,
      detach: () => {
        target.removeEventListener("scroll", onScroll, true);
        for (const node of active) {
          const timer = timers.get(node);
          if (timer !== undefined) clearTimeout(timer);
          delete node.dataset.scrolling;
        }
        active.clear();
      },
    };
    controllers.set(target, controller);
  }

  controller.refCount += 1;
  let disposed = false;

  return () => {
    if (disposed) return;
    disposed = true;
    controller.refCount -= 1;
    if (controller.refCount <= 0) {
      controllers.delete(target);
      controller.detach();
    }
  };
}
