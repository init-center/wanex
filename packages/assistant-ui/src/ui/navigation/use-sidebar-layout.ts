import { useLayoutEffect, useRef } from "react";

type Position = { readonly left: number; readonly top: number };
const rowKey = (row: HTMLElement): string => row.dataset.uiSessionReference ?? row.dataset.uiSession!;

/** Selection owns the glider. Stable row identities let pin/unpin move the actual
 * row; hover and keyboard focus retain their independent feedback. */
export function useSidebarLayout() {
  const libraryRef = useRef<HTMLUListElement | null>(null);
  const highlightRef = useRef<HTMLLIElement | null>(null);
  const previous = useRef(new Map<string, Position>());
  const animations = useRef(new Map<HTMLElement, Animation>());

  function move(): void {
    const library = libraryRef.current, highlight = highlightRef.current;
    if (!library || !highlight) return;
    const row = library.querySelector<HTMLElement>('[data-ui-session]:has([aria-current]), [data-ui-team-item]:has([aria-current]), [data-ui-team-row][aria-current]');
    if (!row?.offsetHeight) { delete library.dataset.hoverActive; return; }
    highlight.style.left = `${row.offsetLeft}px`;
    highlight.style.width = `${row.offsetWidth}px`;
    highlight.style.height = `${row.offsetHeight}px`;
    highlight.style.transform = `translateY(${row.offsetTop}px)`;
    library.dataset.hoverActive = "true";
    if (!highlight.hasAttribute('data-ready')) {
      // The first selection appears in place, without travelling from y=0.
      void getComputedStyle(highlight).transform;
      highlight.setAttribute('data-ready', '');
    }
  }
  useLayoutEffect(() => {
    const library = libraryRef.current;
    if (!library) return;
    const rows = [...library.querySelectorAll<HTMLElement>('[data-ui-session]')].filter(row => row.offsetHeight > 0);
    const positions = new Map(rows.map(row => [rowKey(row), { left: row.offsetLeft, top: row.offsetTop }]));
    const reduced = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches || library.closest('[data-motion="reduce"]') !== null || document.hidden;
    const style = getComputedStyle(library);
    const time = style.getPropertyValue('--dur-layout').trim();
    const duration = Number.parseFloat(time) * (time.endsWith('ms') ? 1 : 1000);
    const easing = style.getPropertyValue('--spring-soft').trim() || 'ease-out';
    for (const [row, animation] of animations.current) {
      if (reduced || !rows.includes(row)) { animation.cancel(); animations.current.delete(row); }
    }
    for (const row of rows) {
      const a = previous.current.get(rowKey(row)), b = positions.get(rowKey(row))!;
      if (reduced || !a || (a.top === b.top && a.left === b.left) || typeof row.animate !== 'function') continue;
      // An interrupted move starts at its current painted position, not its old
      // destination. Unrelated snapshots leave an ongoing animation untouched.
      const transform = getComputedStyle(row).transform;
      const matrix = transform === 'none' ? undefined : new DOMMatrixReadOnly(transform);
      const left = a.left + (matrix?.m41 ?? 0) - b.left;
      const top = a.top + (matrix?.m42 ?? 0) - b.top;
      animations.current.get(row)?.cancel();
      const animation = row.animate([
        { transform: `translate(${left}px, ${top}px)` }, { transform: 'none' },
      ], { duration: Number.isFinite(duration) ? duration : 460, easing });
      animations.current.set(row, animation);
      void animation.finished.then(() => {
        if (animations.current.get(row) === animation) animations.current.delete(row);
      }, () => {});
    }
    previous.current = positions;
    move();
  });
  useLayoutEffect(() => {
    const library = libraryRef.current;
    if (!library) return;
    const resize = typeof ResizeObserver === 'undefined' ? undefined : new ResizeObserver(move);
    const media = window.matchMedia?.('(prefers-reduced-motion: reduce)');
    const cancel = () => { for (const animation of animations.current.values()) animation.cancel(); animations.current.clear(); };
    const visibility = () => { if (document.hidden) cancel(); };
    const reduce = () => { if (media?.matches) cancel(); };
    resize?.observe(library);
    media?.addEventListener('change', reduce);
    document.addEventListener('visibilitychange', visibility);
    return () => { resize?.disconnect(); media?.removeEventListener('change', reduce); document.removeEventListener('visibilitychange', visibility); cancel(); };
  }, []);
  return { libraryRef, highlightRef };
}
