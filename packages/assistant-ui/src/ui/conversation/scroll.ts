import {
  useCallback,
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
interface ScrollGeometry { top: number; height: number; client: number }

export interface ConversationScrollOwnershipOptions {
  readonly sessionKey: string;
  readonly canonicalRevision: string;
  readonly transientRevision?: string;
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
}

export function useConversationScrollOwnership({
  sessionKey,
  canonicalRevision,
  transientRevision,
}: ConversationScrollOwnershipOptions): ConversationScrollOwnership {
  const viewportRef = useRef<HTMLDivElement | null>(null);
  const contentRef = useRef<HTMLDivElement | null>(null);
  const activeSessionKey = useRef<string | undefined>(undefined);
  const followLatest = useRef(true);
  const observed = useRef<ScrollGeometry | undefined>(undefined);
  const programmedTop = useRef<number | undefined>(undefined);
  const input = useRef<{ kind: ConversationScrollInput; at: number; geometry: ScrollGeometry } | undefined>(undefined);
  const prependAnchor = useRef<{
    readonly scrollHeight: number;
    readonly scrollTop: number;
  } | undefined>(undefined);
  const [showJumpToLatest, setShowJumpToLatest] = useState(false);

  const updateJumpVisibility = useCallback((visible: boolean) => {
    setShowJumpToLatest((current) => current === visible ? current : visible);
  }, []);

  const writeScrollTop = useCallback((viewport: HTMLDivElement, top: number) => {
    input.current = undefined;
    viewport.scrollTop = top;
    programmedTop.current = viewport.scrollTop;
    observed.current = readGeometry(viewport);
  }, []);

  const maintainScrollPosition = useCallback(() => {
    const viewport = viewportRef.current;
    if (viewport === null) return;
    const current = readGeometry(viewport);
    // Native scrolling can precede its notification; never overwrite an unread upward move.
    if (followLatest.current && observed.current !== undefined &&
        current.top < Math.min(observed.current.top, current.height - current.client) - 0.5) {
      followLatest.current = false;
    }
    if (followLatest.current) {
      writeScrollTop(viewport, viewport.scrollHeight);
      updateJumpVisibility(false);
      return;
    }
    if (input.current !== undefined && !sameSize(input.current.geometry, current)) input.current = undefined;
    observed.current = current;
    updateJumpVisibility(current.height > current.client);
  }, [updateJumpVisibility, writeScrollTop]);

  useLayoutEffect(() => {
    const viewport = viewportRef.current;
    if (viewport === null) return;
    if (activeSessionKey.current !== sessionKey) {
      activeSessionKey.current = sessionKey;
      followLatest.current = true;
      prependAnchor.current = undefined;
      writeScrollTop(viewport, viewport.scrollHeight);
      updateJumpVisibility(false);
      return;
    }
    if (prependAnchor.current !== undefined) {
      const anchor = prependAnchor.current;
      prependAnchor.current = undefined;
      followLatest.current = false;
      writeScrollTop(viewport, anchor.scrollTop + (viewport.scrollHeight - anchor.scrollHeight));
      updateJumpVisibility(viewport.scrollHeight > viewport.clientHeight);
      return;
    }
    maintainScrollPosition();
  }, [canonicalRevision, maintainScrollPosition, sessionKey, transientRevision, updateJumpVisibility, writeScrollTop]);

  useLayoutEffect(() => {
    const viewport = viewportRef.current;
    if (viewport === null) return;
    return observeConversationScrollInput(viewport, (kind) => {
      const geometry = readGeometry(viewport);
      programmedTop.current = undefined;
      input.current = { kind, at: performance.now(), geometry };
      if (kind === "up" || kind === "drag") followLatest.current = false;
      else if (isAtBottom(geometry)) followLatest.current = true;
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
  }, [sessionKey, updateJumpVisibility]);

  useEffect(() => {
    const content = contentRef.current;
    if (content === null || typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(() => maintainScrollPosition());
    observer.observe(content);
    return () => observer.disconnect();
  }, [maintainScrollPosition, sessionKey]);

  const handleScroll = useCallback((event: ReactUIEvent<HTMLDivElement>) => {
    const current = readGeometry(event.currentTarget);
    const previous = observed.current;
    const ownWrite = programmedTop.current !== undefined && Math.abs(current.top - programmedTop.current) < 0.5;
    programmedTop.current = undefined;
    const evidence = input.current;
    if (!ownWrite) {
      if (evidence?.kind === "up") followLatest.current = false;
      else if (evidence !== undefined && performance.now() - evidence.at <= INPUT_EVIDENCE_MAX_AGE_MS &&
          sameSize(evidence.geometry, current) && current.top > evidence.geometry.top && isAtBottom(current)) {
        followLatest.current = true;
        input.current = undefined;
      } else if ((previous !== undefined && sameSize(previous, current) && current.top < previous.top - 0.5) ||
          current.height - current.client - current.top > NEAR_LATEST_THRESHOLD_PX) followLatest.current = false;
    }
    observed.current = current;
    updateJumpVisibility(!followLatest.current && current.height > current.client);
  }, [updateJumpVisibility]);

  const jumpToLatest = useCallback(() => {
    const viewport = viewportRef.current;
    if (viewport === null) return;
    followLatest.current = true;
    writeScrollTop(viewport, viewport.scrollHeight);
    updateJumpVisibility(false);
  }, [updateJumpVisibility, writeScrollTop]);

  const prepareForHistoryPrepend = useCallback((options?: { readonly managed?: boolean }) => {
    const viewport = viewportRef.current;
    if (viewport === null) return;
    followLatest.current = false;
    if (options?.managed) { prependAnchor.current = undefined; return; }
    prependAnchor.current = {
      scrollHeight: viewport.scrollHeight,
      scrollTop: viewport.scrollTop,
    };
  }, []);

  const navigateToElement = useCallback((element: HTMLElement) => {
    const viewport = viewportRef.current;
    if (viewport === null || !viewport.contains(element)) return;
    followLatest.current = false;
    prependAnchor.current = undefined;
    writeScrollTop(viewport, viewport.scrollTop + element.getBoundingClientRect().top - viewport.getBoundingClientRect().top - 12);
    updateJumpVisibility(viewport.scrollHeight > viewport.clientHeight);
  }, [updateJumpVisibility, writeScrollTop]);

  const cancelHistoryPrepend = useCallback(() => {
    prependAnchor.current = undefined;
  }, []);

  return {
    isFollowing: () => followLatest.current,
    pauseFollowing: () => { followLatest.current = false; input.current = undefined; },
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

function readGeometry(viewport: HTMLDivElement): ScrollGeometry {
  return { top: viewport.scrollTop, height: viewport.scrollHeight, client: viewport.clientHeight };
}
function sameSize(a: ScrollGeometry, b: ScrollGeometry): boolean {
  return a.height === b.height && a.client === b.client;
}
function isAtBottom(geometry: ScrollGeometry): boolean {
  return geometry.height - geometry.client - geometry.top <= BOTTOM_EPSILON_PX;
}
