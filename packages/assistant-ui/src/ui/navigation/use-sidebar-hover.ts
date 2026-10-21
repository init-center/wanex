import { useRef, type PointerEvent } from 'react';

/** One local highlight follows navigation rows without rendering on pointer movement. */
export function useSidebarHover() {
  const libraryRef = useRef<HTMLDivElement | null>(null);
  const highlightRef = useRef<HTMLDivElement | null>(null);
  const currentRow = useRef<Element | null>(null);

  function clear(): void {
    currentRow.current = null;
    if (libraryRef.current) delete libraryRef.current.dataset.hoverActive;
  }

  function onPointerMove(event: PointerEvent<HTMLDivElement>): void {
    if (event.pointerType === 'touch' || !(event.target instanceof Element)) { clear(); return; }
    const row = event.target.closest('[data-ui-session], [data-ui-team-row]');
    const library = libraryRef.current, highlight = highlightRef.current;
    if (!row || !library?.contains(row) || !highlight || event.target.closest('[role="menu"], form')) { clear(); return; }
    if (currentRow.current === row) return;
    currentRow.current = row;
    const bounds = row.getBoundingClientRect(), container = library.getBoundingClientRect();
    // CSSOM properties are compatible with the Host's style-src self policy.
    highlight.style.transition = library.dataset.hoverActive === 'true' ? '' : 'none';
    highlight.style.left = `${bounds.left - container.left + library.scrollLeft}px`;
    highlight.style.width = `${bounds.width}px`;
    highlight.style.height = `${bounds.height}px`;
    highlight.style.transform = `translateY(${bounds.top - container.top + library.scrollTop}px)`;
    library.dataset.hoverActive = 'true';
  }

  return { libraryRef, highlightRef, onPointerMove, clear };
}
