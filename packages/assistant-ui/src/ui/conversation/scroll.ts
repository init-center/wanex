import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type RefObject,
  type UIEvent as ReactUIEvent,
} from "react";
import { observeConversationScrollInput, type ConversationScrollInput } from "./scroll-input.js";

const NEAR_LATEST_THRESHOLD_PX = 64;
const BOTTOM_EPSILON_PX = 1;
const INPUT_EVIDENCE_MAX_AGE_MS = 1000;
const MAX_SAVED_SCROLL_ENTRIES = 100;
const RESTORE_SETTLE_WINDOW_MS = 800;

interface ScrollGeometry { top: number; height: number; client: number }

export interface ReadingScrollAnchor {
  readonly key: string;
  readonly offset: number;
}

export interface SavedConversationScrollState {
  readonly followLatest: boolean;
  readonly scrollTop: number;
  readonly anchor?: ReadingScrollAnchor;
}

export interface ConversationScrollMemory {
  get(key: string): SavedConversationScrollState | undefined;
  set(key: string, state: SavedConversationScrollState): void;
  delete(key: string): void;
}

export function createConversationScrollMemory(
  maxEntries = MAX_SAVED_SCROLL_ENTRIES,
): ConversationScrollMemory {
  const entries = new Map<string, SavedConversationScrollState>();
  return {
    get(key) {
      return entries.get(key);
    },
    set(key, state) {
      entries.delete(key);
      entries.set(key, state);
      if (entries.size > maxEntries) {
        const oldest = entries.keys().next().value;
        if (oldest !== undefined) entries.delete(oldest);
      }
    },
    delete(key) {
      entries.delete(key);
    },
  };
}

const ConversationScrollMemoryContext = createContext<ConversationScrollMemory | undefined>(
  undefined,
);

export const ConversationScrollMemoryProvider = ConversationScrollMemoryContext.Provider;

export interface ConversationScrollOwnershipOptions {
  readonly sessionKey: string;
  readonly canonicalRevision: string;
  readonly transientRevision?: string;
  readonly persistPosition?: boolean;
}

export interface ConversationScrollOwnership {
  readonly viewportRef: RefObject<HTMLDivElement | null>;
  readonly contentRef: RefObject<HTMLDivElement | null>;
  readonly showJumpToLatest: boolean;
  readonly handleScroll: (event: ReactUIEvent<HTMLDivElement>) => void;
  readonly jumpToLatest: () => void;
  readonly navigateToElement: (element: HTMLElement) => void;
  readonly prepareForHistoryPrepend: (options?: { readonly managed?: boolean }) => void;
  readonly cancelHistoryPrepend: () => void;
  readonly pauseFollowing: () => void;
  readonly isFollowing: () => boolean;
  readonly syncScrollPosition: () => void;
}

export function useConversationScrollOwnership({
  sessionKey,
  canonicalRevision,
  transientRevision,
  persistPosition = true,
}: ConversationScrollOwnershipOptions): ConversationScrollOwnership {
  const providedMemory = useContext(ConversationScrollMemoryContext);
  const localMemory = useRef<ConversationScrollMemory | undefined>(undefined);
  if (providedMemory === undefined && localMemory.current === undefined) {
    localMemory.current = createConversationScrollMemory();
  }
  const scrollMemory = providedMemory ?? localMemory.current!;
  const viewportRef = useRef<HTMLDivElement | null>(null);
  const contentRef = useRef<HTMLDivElement | null>(null);
  const activeSessionKey = useRef<string | undefined>(undefined);
  const activePersist = useRef(persistPosition);
  const followLatest = useRef(true);
  const observed = useRef<ScrollGeometry | undefined>(undefined);
  const programmedTop = useRef<number | undefined>(undefined);
  const input = useRef<{ kind: ConversationScrollInput; at: number; geometry: ScrollGeometry } | undefined>(undefined);
  const pendingRestore = useRef<{
    readonly sessionKey: string;
    readonly targetTop: number;
    readonly anchor?: ReadingScrollAnchor;
    readonly expiresAt: number;
  } | undefined>(undefined);
  const prependAnchor = useRef<{
    readonly scrollHeight: number;
    readonly scrollTop: number;
  } | undefined>(undefined);
  const [showJumpToLatest, setShowJumpToLatest] = useState(false);

  const updateJumpVisibility = useCallback((visible: boolean) => {
    setShowJumpToLatest((current) => current === visible ? current : visible);
  }, []);

  const persistCurrentState = useCallback((
    key: string | undefined,
    persist: boolean,
    following: boolean,
    top: number,
    viewport: HTMLDivElement | null,
  ) => {
    if (!persist || key === undefined) return;
    const anchor = !following && viewport !== null ? captureReadingAnchor(viewport) : undefined;
    scrollMemory.set(key, {
      followLatest: following,
      scrollTop: Math.max(0, top),
      ...(anchor === undefined ? {} : { anchor }),
    });
  }, [scrollMemory]);

  const writeScrollTop = useCallback((
    viewport: HTMLDivElement,
    top: number,
    options?: { readonly persist?: boolean },
  ) => {
    input.current = undefined;
    viewport.scrollTop = top;
    programmedTop.current = viewport.scrollTop;
    observed.current = readGeometry(viewport);
    if (options?.persist !== false) {
      persistCurrentState(
        activeSessionKey.current,
        activePersist.current,
        followLatest.current,
        viewport.scrollTop,
        viewport,
      );
    }
  }, [persistCurrentState]);

  const maintainScrollPosition = useCallback(() => {
    const viewport = viewportRef.current;
    if (viewport === null) return;
    const restore = pendingRestore.current;
    if (restore !== undefined) {
      if (restore.sessionKey !== activeSessionKey.current || performance.now() > restore.expiresAt) {
        pendingRestore.current = undefined;
      } else {
        const target = resolveAnchorScrollTop(viewport, restore.anchor) ?? restore.targetTop;
        writeScrollTop(viewport, target, { persist: false });
        const maxScroll = Math.max(0, viewport.scrollHeight - viewport.clientHeight);
        if (maxScroll >= target - 1) {
          pendingRestore.current = undefined;
          persistCurrentState(
            activeSessionKey.current,
            activePersist.current,
            false,
            viewport.scrollTop,
            viewport,
          );
        }
        updateJumpVisibility(viewport.scrollHeight > viewport.clientHeight);
        return;
      }
    }
    const current = readGeometry(viewport);
    // Native scrolling can precede its notification; never overwrite an unread upward move.
    if (followLatest.current && observed.current !== undefined &&
        current.top < Math.min(observed.current.top, current.height - current.client) - 0.5) {
      followLatest.current = false;
      persistCurrentState(activeSessionKey.current, activePersist.current, false, current.top, viewport);
    }
    if (followLatest.current) {
      writeScrollTop(viewport, viewport.scrollHeight);
      updateJumpVisibility(false);
      return;
    }
    if (input.current !== undefined && !sameSize(input.current.geometry, current)) input.current = undefined;
    observed.current = current;
    updateJumpVisibility(current.height > current.client);
  }, [persistCurrentState, updateJumpVisibility, writeScrollTop]);

  // Reset activeSessionKey when React <Activity mode="hidden"> cleans up layout effects so
  // returning to mode="visible" restores scrollTop immediately before paint (Chromium resets
  // scrollTop to 0 when an element transitions through display: none).
  useLayoutEffect(() => {
    return () => {
      activeSessionKey.current = undefined;
    };
  }, []);

  useLayoutEffect(() => {
    const viewport = viewportRef.current;
    if (viewport === null) return;
    if (activeSessionKey.current !== sessionKey) {
      const previousKey = activeSessionKey.current;
      const previousPersist = activePersist.current;
      if (
        previousKey !== undefined &&
        previousPersist &&
        observed.current !== undefined &&
        pendingRestore.current?.sessionKey !== previousKey
      ) {
        const existing = scrollMemory.get(previousKey);
        const top = Math.max(0, observed.current.top);
        const keepAnchor =
          !followLatest.current &&
          existing?.anchor !== undefined &&
          Math.abs(existing.scrollTop - top) < 0.5
            ? existing.anchor
            : undefined;
        scrollMemory.set(previousKey, {
          followLatest: followLatest.current,
          scrollTop: top,
          ...(keepAnchor === undefined ? {} : { anchor: keepAnchor }),
        });
      }
      activeSessionKey.current = sessionKey;
      activePersist.current = persistPosition;
      prependAnchor.current = undefined;
      pendingRestore.current = undefined;
      input.current = undefined;
      const saved = persistPosition ? scrollMemory.get(sessionKey) : undefined;
      if (saved !== undefined && !saved.followLatest) {
        followLatest.current = false;
        const target = resolveAnchorScrollTop(viewport, saved.anchor) ?? saved.scrollTop;
        writeScrollTop(viewport, target, { persist: false });
        const maxScroll = Math.max(0, viewport.scrollHeight - viewport.clientHeight);
        if (target > 1 && maxScroll < target - 1) {
          pendingRestore.current = {
            sessionKey,
            targetTop: saved.scrollTop,
            ...(saved.anchor === undefined ? {} : { anchor: saved.anchor }),
            expiresAt: performance.now() + RESTORE_SETTLE_WINDOW_MS,
          };
        } else {
          persistCurrentState(sessionKey, persistPosition, false, viewport.scrollTop, viewport);
        }
        updateJumpVisibility(viewport.scrollHeight > viewport.clientHeight);
        return;
      }
      followLatest.current = true;
      writeScrollTop(viewport, viewport.scrollHeight);
      updateJumpVisibility(false);
      return;
    }
    activePersist.current = persistPosition;
    if (prependAnchor.current !== undefined) {
      const anchor = prependAnchor.current;
      prependAnchor.current = undefined;
      pendingRestore.current = undefined;
      followLatest.current = false;
      writeScrollTop(viewport, anchor.scrollTop + (viewport.scrollHeight - anchor.scrollHeight));
      updateJumpVisibility(viewport.scrollHeight > viewport.clientHeight);
      return;
    }
    maintainScrollPosition();
  }, [
    canonicalRevision,
    maintainScrollPosition,
    persistCurrentState,
    persistPosition,
    scrollMemory,
    sessionKey,
    transientRevision,
    updateJumpVisibility,
    writeScrollTop,
  ]);

  useLayoutEffect(() => {
    const viewport = viewportRef.current;
    if (viewport === null) return;
    return observeConversationScrollInput(viewport, (kind) => {
      const geometry = readGeometry(viewport);
      pendingRestore.current = undefined;
      programmedTop.current = undefined;
      input.current = { kind, at: performance.now(), geometry };
      if (kind === "up" || kind === "drag") followLatest.current = false;
      else if (isAtBottom(geometry)) followLatest.current = true;
      persistCurrentState(
        activeSessionKey.current,
        activePersist.current,
        followLatest.current,
        geometry.top,
        viewport,
      );
      updateJumpVisibility(!followLatest.current && geometry.height > geometry.client);
    }, (reason) => {
      const evidence = input.current;
      if (evidence === undefined) return;
      const current = readGeometry(viewport);
      const moved = evidence.kind === "up" ? current.top < evidence.geometry.top
        : evidence.kind === "down" ? current.top > evidence.geometry.top : current.top !== evidence.geometry.top;
      // A previous animation may end after fresh input, before its first movement.
      if (reason === "cancel" || !sameSize(evidence.geometry, current) || moved) input.current = undefined;
    });
  }, [persistCurrentState, sessionKey, updateJumpVisibility]);

  useEffect(() => {
    const content = contentRef.current;
    if (content === null || typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(() => maintainScrollPosition());
    observer.observe(content);
    if (viewportRef.current !== null) observer.observe(viewportRef.current);
    return () => observer.disconnect();
  }, [maintainScrollPosition, sessionKey]);

  const handleScroll = useCallback((event: ReactUIEvent<HTMLDivElement>) => {
    const viewport = event.currentTarget;
    const current = readGeometry(viewport);
    const previous = observed.current;
    const ownWrite = programmedTop.current !== undefined && Math.abs(current.top - programmedTop.current) < 0.5;
    programmedTop.current = undefined;
    const evidence = input.current;
    const layoutOnlyResize =
      previous !== undefined &&
      previous.height > 0 &&
      previous.client > 0 &&
      !sameSize(previous, current) &&
      (Math.abs(current.top - previous.top) < 0.5 ||
        Math.abs(current.top - Math.max(0, current.height - current.client)) < 0.5);
    if (!ownWrite) {
      pendingRestore.current = undefined;
      if (evidence?.kind === "up") followLatest.current = false;
      else if (evidence !== undefined && performance.now() - evidence.at <= INPUT_EVIDENCE_MAX_AGE_MS &&
          sameSize(evidence.geometry, current) && current.top > evidence.geometry.top && isAtBottom(current)) {
        followLatest.current = true;
        input.current = undefined;
      } else if (layoutOnlyResize) {
        if (followLatest.current && !isAtBottom(current)) {
          writeScrollTop(viewport, viewport.scrollHeight);
          updateJumpVisibility(false);
          return;
        }
      } else if (
        (previous !== undefined &&
          current.top < Math.min(previous.top, current.height - current.client) - 0.5) ||
        current.height - current.client - current.top > NEAR_LATEST_THRESHOLD_PX
      ) {
        followLatest.current = false;
      }
    }
    observed.current = current;
    if (pendingRestore.current === undefined) {
      persistCurrentState(
        activeSessionKey.current,
        activePersist.current,
        followLatest.current,
        current.top,
        viewport,
      );
    }
    updateJumpVisibility(!followLatest.current && current.height > current.client);
  }, [persistCurrentState, updateJumpVisibility, writeScrollTop]);

  const jumpToLatest = useCallback(() => {
    const viewport = viewportRef.current;
    if (viewport === null) return;
    pendingRestore.current = undefined;
    followLatest.current = true;
    writeScrollTop(viewport, viewport.scrollHeight);
    updateJumpVisibility(false);
  }, [updateJumpVisibility, writeScrollTop]);

  const prepareForHistoryPrepend = useCallback((options?: { readonly managed?: boolean }) => {
    const viewport = viewportRef.current;
    if (viewport === null) return;
    pendingRestore.current = undefined;
    followLatest.current = false;
    persistCurrentState(activeSessionKey.current, activePersist.current, false, viewport.scrollTop, viewport);
    if (options?.managed) { prependAnchor.current = undefined; return; }
    prependAnchor.current = {
      scrollHeight: viewport.scrollHeight,
      scrollTop: viewport.scrollTop,
    };
  }, [persistCurrentState]);

  const navigateToElement = useCallback((element: HTMLElement) => {
    const viewport = viewportRef.current;
    if (viewport === null || !viewport.contains(element)) return;
    pendingRestore.current = undefined;
    followLatest.current = false;
    prependAnchor.current = undefined;
    writeScrollTop(viewport, viewport.scrollTop + element.getBoundingClientRect().top - viewport.getBoundingClientRect().top - 12);
    updateJumpVisibility(viewport.scrollHeight > viewport.clientHeight);
  }, [updateJumpVisibility, writeScrollTop]);

  const cancelHistoryPrepend = useCallback(() => {
    prependAnchor.current = undefined;
  }, []);

  const pauseFollowing = useCallback(() => {
    pendingRestore.current = undefined;
    followLatest.current = false;
    input.current = undefined;
    const viewport = viewportRef.current;
    const top = viewport?.scrollTop ?? observed.current?.top ?? 0;
    persistCurrentState(activeSessionKey.current, activePersist.current, false, top, viewport);
  }, [persistCurrentState]);

  return {
    isFollowing: () => followLatest.current,
    pauseFollowing,
    syncScrollPosition: maintainScrollPosition,
    viewportRef,
    contentRef,
    showJumpToLatest,
    handleScroll,
    jumpToLatest,
    navigateToElement,
    prepareForHistoryPrepend,
    cancelHistoryPrepend,
  };
}

function captureReadingAnchor(viewport: HTMLDivElement): ReadingScrollAnchor | undefined {
  const viewportRect = viewport.getBoundingClientRect();
  if (viewportRect.height <= 0) return undefined;
  const items = viewport.querySelectorAll<HTMLElement>("[data-ui-timeline-item]");
  for (const item of items) {
    const rect = item.getBoundingClientRect();
    if (rect.height <= 0) continue;
    if (rect.bottom > viewportRect.top + 4) {
      const key = item.dataset.uiTimelineItem;
      if (key) return { key, offset: rect.top - viewportRect.top };
    }
  }
  return undefined;
}

function resolveAnchorScrollTop(
  viewport: HTMLDivElement,
  anchor: ReadingScrollAnchor | undefined,
): number | undefined {
  if (anchor === undefined) return undefined;
  const viewportRect = viewport.getBoundingClientRect();
  if (viewportRect.height <= 0) return undefined;
  const items = viewport.querySelectorAll<HTMLElement>("[data-ui-timeline-item]");
  for (const item of items) {
    if (item.dataset.uiTimelineItem === anchor.key) {
      const rect = item.getBoundingClientRect();
      if (rect.height <= 0) return undefined;
      return Math.max(0, viewport.scrollTop + (rect.top - viewportRect.top) - anchor.offset);
    }
  }
  return undefined;
}

function readGeometry(viewport: HTMLDivElement): ScrollGeometry {
  return { top: viewport.scrollTop, height: viewport.scrollHeight, client: viewport.clientHeight };
}
function sameSize(a: ScrollGeometry, b: ScrollGeometry): boolean {
  return a.height === b.height && a.client === b.client;
}
function isAtBottom(geometry: ScrollGeometry): boolean {
  return geometry.height - geometry.client - geometry.top <= BOTTOM_EPSILON_PX;
}
