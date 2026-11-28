import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { encodeQrMatrix, encodeQrRoundedSvg, type QrMatrix } from "./qr-svg.js";
import {
  pickRandomTreePalette,
  type TreeQrPalette,
} from "./tree-qr-palette.js";
import type { TreeQrScene } from "./tree-qr-scene.js";
import type { TreeQrRenderer } from "./tree-qr-webgpu.js";
import styles from "./magic-tree-qr.module.css";

declare const __WANEX_BROWSER_BUNDLE__: boolean | undefined;

interface TreeQrEngineModule {
  readonly buildTreeQrScene: (matrix: QrMatrix, seed: number) => TreeQrScene;
  readonly createWebGpuTreeQrRenderer: (
    canvas: HTMLCanvasElement,
    scene: TreeQrScene,
    palette: TreeQrPalette,
  ) => Promise<TreeQrRenderer | null>;
  readonly createWebGl2TreeQrRenderer: (
    canvas: HTMLCanvasElement,
    scene: TreeQrScene,
    palette: TreeQrPalette,
  ) => TreeQrRenderer | null;
}

const TREE_QR_ASSET_PATH = "/assets/tree-qr.js";
let cachedTreeQrEngine: Promise<TreeQrEngineModule> | undefined;

function loadTreeQrEngine(): Promise<TreeQrEngineModule> {
  if (cachedTreeQrEngine !== undefined) return cachedTreeQrEngine;
  const loading: Promise<TreeQrEngineModule> =
    typeof __WANEX_BROWSER_BUNDLE__ !== "undefined" && __WANEX_BROWSER_BUNDLE__
      ? (import(/* @vite-ignore */ TREE_QR_ASSET_PATH) as Promise<TreeQrEngineModule>)
      : Promise.all([
          import("./tree-qr-scene.js"),
          import("./tree-qr-webgpu.js"),
          import("./tree-qr-webgl.js"),
        ]).then(([sceneMod, webgpuMod, webglMod]) => ({
          buildTreeQrScene: sceneMod.buildTreeQrScene,
          createWebGpuTreeQrRenderer: webgpuMod.createWebGpuTreeQrRenderer,
          createWebGl2TreeQrRenderer: webglMod.createWebGl2TreeQrRenderer,
        }));
  cachedTreeQrEngine = loading.catch((error: unknown) => {
    if (cachedTreeQrEngine === loading) cachedTreeQrEngine = undefined;
    throw error;
  });
  return cachedTreeQrEngine;
}

export interface MagicTreeQrLabels {
  readonly showTree: string;
  readonly showFlat: string;
  readonly useClassic: string;
  readonly useTree: string;
}

export interface MagicTreeQrProps {
  readonly text: string;
  readonly label: string;
  readonly size?: number;
  readonly autoFlattenDelayMs?: number;
  readonly morphDurationMs?: number;
  readonly showControls?: boolean;
  readonly labels?: MagicTreeQrLabels;
  readonly className?: string;
}

const DEFAULT_LABELS: MagicTreeQrLabels = {
  showTree: "View 3D tree",
  showFlat: "View flat QR",
  useClassic: "Use standard QR",
  useTree: "Use 3D tree QR",
};

function easeInOutCubic(t: number): number {
  const c = Math.max(0, Math.min(1, t));
  return c < 0.5 ? 4 * c * c * c : 1 - (-2 * c + 2) ** 3 / 2;
}

function isReducedMotionActive(): boolean {
  if (typeof document !== "undefined" && document.querySelector('[data-motion="reduce"]') !== null) {
    return true;
  }
  if (typeof window !== "undefined" && typeof window.matchMedia === "function") {
    return window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  }
  return false;
}

function browserHasWebGpuApi(): boolean {
  return (
    typeof navigator !== "undefined" &&
    "gpu" in navigator &&
    Boolean((navigator as { readonly gpu?: unknown }).gpu)
  );
}

function canvasSupportsWebGl2(canvas: HTMLCanvasElement): boolean {
  try {
    return (
      canvas.getContext("webgl2", {
        alpha: true,
        antialias: true,
        depth: true,
        powerPreference: "high-performance",
        premultipliedAlpha: true,
      }) !== null
    );
  } catch {
    return false;
  }
}

/**
 * Modern rounded-module and rounded-finder ISO/IEC 18004 SVG QR code.
 * Used for compact inline guides, classic-mode fallback, and reduced-motion views.
 */
export function QrCode({
  text,
  label,
  quietZone = 2,
  className,
}: {
  readonly text: string;
  readonly label: string;
  readonly quietZone?: number;
  readonly className?: string;
}): ReactNode {
  const svg = useMemo(() => {
    try {
      return encodeQrRoundedSvg(text, quietZone);
    } catch {
      return undefined;
    }
  }, [text, quietZone]);

  if (!svg) return null;

  return (
    <svg
      className={className}
      viewBox={`0 0 ${svg.viewBoxSize} ${svg.viewBoxSize}`}
      role="img"
      aria-label={label}
    >
      <path d={svg.finderOuterPath} fill="currentColor" fillRule="evenodd" />
      <path d={svg.finderInnerPath} fill="currentColor" />
      <path d={svg.dataPath} fill="currentColor" />
    </svg>
  );
}

interface PreparedTreeQr {
  readonly matrix: QrMatrix;
  readonly seed: number;
  readonly palette: TreeQrPalette;
}

/**
 * Interactive 3D voxel tree QR code with automatic browser GPU feature detection:
 * WebGPU -> WebGL2 -> crisp rounded SVG fallback.
 *
 * Opens as a living 3D tree in a freshly randomized high-contrast botanical palette,
 * morphs into a flat scannable 2D QR after ~1 second (halting GPU work at rest),
 * and lets the user click to toggle back to the tree or switch to a classic SVG QR.
 */
export function MagicTreeQr({
  text,
  label,
  size = 220,
  autoFlattenDelayMs = 1000,
  morphDurationMs = 850,
  showControls: showControlsProp = true,
  labels = DEFAULT_LABELS,
  className,
}: MagicTreeQrProps): ReactNode {
  const prepared = useMemo<PreparedTreeQr | undefined>(() => {
    try {
      const matrix = encodeQrMatrix(text);
      const seed = Math.floor(Math.random() * 100_000) + 1;
      const palette = pickRandomTreePalette();
      return { matrix, seed, palette };
    } catch {
      return undefined;
    }
  }, [text]);

  const [reducedMotion, setReducedMotion] = useState<boolean>(() => isReducedMotionActive());
  const [classicMode, setClassicMode] = useState(false);
  const [backend, setBackend] = useState<"pending" | "webgpu" | "webgl2" | "svg">(() =>
    reducedMotion ? "svg" : "pending",
  );
  const [gpuCapable, setGpuCapable] = useState(false);
  const [targetMode, setTargetMode] = useState<"tree" | "flat">(() =>
    reducedMotion ? "flat" : "tree",
  );
  const [flatBackdropVisible, setFlatBackdropVisible] = useState(() => reducedMotion);

  useEffect(() => {
    const syncReducedMotion = () => {
      const next = isReducedMotionActive();
      setReducedMotion((previous) => {
        if (previous === next) return previous;
        if (next) {
          setBackend("svg");
          setTargetMode("flat");
          flatBackdropRef.current = true;
          setFlatBackdropVisible(true);
        } else {
          setBackend("pending");
        }
        return next;
      });
    };
    syncReducedMotion();
    const media =
      typeof window !== "undefined" && typeof window.matchMedia === "function"
        ? window.matchMedia("(prefers-reduced-motion: reduce)")
        : undefined;
    media?.addEventListener?.("change", syncReducedMotion);
    const observer =
      typeof document !== "undefined" && typeof MutationObserver !== "undefined"
        ? new MutationObserver(syncReducedMotion)
        : undefined;
    if (observer && document.documentElement) {
      observer.observe(document.documentElement, {
        attributes: true,
        subtree: true,
        attributeFilter: ["data-motion"],
      });
    }
    return () => {
      media?.removeEventListener?.("change", syncReducedMotion);
      observer?.disconnect();
    };
  }, []);

  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const rendererRef = useRef<TreeQrRenderer | null>(null);
  const rafRef = useRef<number | null>(null);
  const autoTimerRef = useRef<number | undefined>(undefined);
  const progressRef = useRef<number>(reducedMotion ? 1 : 0);
  const targetProgressRef = useRef<number>(reducedMotion ? 1 : 0);
  const morphRef = useRef<{ readonly from: number; readonly to: number; readonly startMs: number } | null>(null);
  const t0Ref = useRef<number>(0);
  const burstTimeRef = useRef<number>(-10);
  const flatBackdropRef = useRef<boolean>(reducedMotion);
  const startLoopRef = useRef<(() => void) | null>(null);

  const triggerMorph = useCallback(
    (nextTarget: 0 | 1) => {
      if (autoTimerRef.current !== undefined) {
        window.clearTimeout(autoTimerRef.current);
        autoTimerRef.current = undefined;
      }
      const now = performance.now();
      targetProgressRef.current = nextTarget;
      morphRef.current = {
        from: progressRef.current,
        to: nextTarget,
        startMs: now,
      };
      burstTimeRef.current = (now - t0Ref.current) * 0.001;
      setTargetMode(nextTarget === 1 ? "flat" : "tree");
      startLoopRef.current?.();
    },
    [],
  );

  const handleToggleTreeFlat = useCallback(() => {
    const next: 0 | 1 = targetProgressRef.current >= 0.5 ? 0 : 1;
    triggerMorph(next);
  }, [triggerMorph]);

  useEffect(() => {
    if (!prepared || classicMode || reducedMotion) {
      return;
    }

    const canvas = canvasRef.current;
    if (!canvas) return;

    let cancelled = false;
    const dpr = Math.min(typeof window !== "undefined" ? window.devicePixelRatio || 1 : 1, 2);
    canvas.width = Math.max(1, Math.round(size * dpr));
    canvas.height = Math.max(1, Math.round(size * dpr));

    const mountRenderer = (renderer: TreeQrRenderer | null) => {
      if (cancelled) {
        renderer?.dispose();
        return;
      }
      if (!renderer) {
        setGpuCapable(false);
        setBackend("svg");
        setTargetMode("flat");
        flatBackdropRef.current = true;
        setFlatBackdropVisible(true);
        return;
      }

      rendererRef.current = renderer;
      renderer.resize(size, size, dpr);
      setGpuCapable(true);
      setBackend(renderer.backend);

      progressRef.current = 0;
      targetProgressRef.current = 0;
      morphRef.current = null;
      flatBackdropRef.current = false;
      setTargetMode("tree");
      setFlatBackdropVisible(false);

      const t0 = performance.now();
      t0Ref.current = t0;
      burstTimeRef.current = -10;

      const step = (now: number) => {
        if (cancelled || !rendererRef.current) {
          rafRef.current = null;
          return;
        }
        const morph = morphRef.current;
        if (morph !== null) {
          const elapsed = now - morph.startMs;
          const t = morphDurationMs <= 0 ? 1 : Math.min(1, elapsed / morphDurationMs);
          progressRef.current = morph.from + (morph.to - morph.from) * easeInOutCubic(t);
          if (t >= 1) {
            progressRef.current = morph.to;
            morphRef.current = null;
          }
        }

        const prog = progressRef.current;
        const shouldShowBackdrop = prog >= 0.86;
        if (shouldShowBackdrop !== flatBackdropRef.current) {
          flatBackdropRef.current = shouldShowBackdrop;
          setFlatBackdropVisible(shouldShowBackdrop);
        }

        const timeSec = (now - t0) * 0.001;
        const invProg = 1 - prog;
        const burstAge = burstTimeRef.current >= 0 ? Math.max(0, timeSec - burstTimeRef.current) : 10;
        const springBob = Math.exp(-burstAge * 5.5) * Math.sin(burstAge * 12) * 0.014 * invProg;
        const camBobX = Math.sin(timeSec * 0.16) * 0.005 * invProg;
        const camBobY = Math.sin(timeSec * 0.12 + 1) * 0.003 * invProg + springBob;

        rendererRef.current.render(timeSec, prog, burstTimeRef.current, camBobX, camBobY);

        // Stop GPU animation completely once settled in flat 2D QR mode (0% idle GPU).
        if (targetProgressRef.current === 1 && prog >= 0.9999 && morphRef.current === null) {
          rafRef.current = null;
          return;
        }
        rafRef.current = window.requestAnimationFrame(step);
      };

      const ensureLoop = () => {
        if (cancelled || rafRef.current !== null || !rendererRef.current) return;
        rafRef.current = window.requestAnimationFrame(step);
      };

      startLoopRef.current = ensureLoop;
      renderer.render(0, 0);
      ensureLoop();

      autoTimerRef.current = window.setTimeout(() => {
        autoTimerRef.current = undefined;
        if (cancelled) return;
        triggerMorph(1);
      }, autoFlattenDelayMs);
    };

    const hasWebGpu = browserHasWebGpuApi();
    const hasWebGl2 = !hasWebGpu && canvasSupportsWebGl2(canvas);
    if (!hasWebGpu && !hasWebGl2) {
      mountRenderer(null);
      return () => {
        cancelled = true;
      };
    }

    void loadTreeQrEngine()
      .then(async (engine) => {
        if (cancelled) return;
        const scene = engine.buildTreeQrScene(prepared.matrix, prepared.seed);
        if (hasWebGpu) {
          try {
            const gpuRenderer = await engine.createWebGpuTreeQrRenderer(
              canvas,
              scene,
              prepared.palette,
            );
            if (cancelled) {
              gpuRenderer?.dispose();
              return;
            }
            if (gpuRenderer) {
              mountRenderer(gpuRenderer);
              return;
            }
          } catch {
            if (cancelled) return;
          }
          if (!canvasSupportsWebGl2(canvas)) {
            mountRenderer(null);
            return;
          }
        }
        mountRenderer(engine.createWebGl2TreeQrRenderer(canvas, scene, prepared.palette));
      })
      .catch(() => {
        if (!cancelled) mountRenderer(null);
      });

    return () => {
      cancelled = true;
      if (autoTimerRef.current !== undefined) {
        window.clearTimeout(autoTimerRef.current);
        autoTimerRef.current = undefined;
      }
      if (rafRef.current !== null) {
        window.cancelAnimationFrame(rafRef.current);
        rafRef.current = null;
      }
      startLoopRef.current = null;
      rendererRef.current?.dispose();
      rendererRef.current = null;
    };
  }, [prepared, classicMode, reducedMotion, size, autoFlattenDelayMs, morphDurationMs, triggerMorph]);

  if (!prepared) return null;

  const showSvgFallback = reducedMotion || classicMode || backend === "svg";
  const effectiveMode = classicMode ? "classic" : showSvgFallback ? "flat" : targetMode;
  const effectiveBackend = showSvgFallback ? "svg" : backend;
  const showControls = showControlsProp && !reducedMotion && gpuCapable;

  return (
    <div
      className={className ? `${styles.root} ${className}` : styles.root}
      data-ui-magic-tree-qr=""
      data-qr-mode={effectiveMode}
      data-qr-backend={effectiveBackend}
      data-qr-season={prepared.palette.season}
      data-qr-palette={prepared.palette.id}
    >
      {showSvgFallback ? (
        <div
          className={styles.stage}
          data-static="true"
          style={{ width: size, height: size }}
        >
          <div className={styles.svgFrame} data-theme="light">
            <QrCode text={text} label={label} quietZone={2} />
          </div>
        </div>
      ) : (
        <button
          type="button"
          className={styles.stage}
          data-flat-backdrop={flatBackdropVisible ? "true" : "false"}
          style={{ width: size, height: size }}
          aria-label={
            targetMode === "flat"
              ? `${label} · ${labels.showTree}`
              : `${label} · ${labels.showFlat}`
          }
          onClick={handleToggleTreeFlat}
        >
          <span className={styles.flatBackdrop} data-theme="light" aria-hidden="true" />
          <canvas ref={canvasRef} className={styles.canvas} />
        </button>
      )}

      {showControls ? (
        <div className={styles.controls}>
          {!classicMode ? (
            <>
              <button
                type="button"
                className={styles.controlLink}
                data-ui-qr-toggle-view=""
                onClick={handleToggleTreeFlat}
              >
                {targetMode === "flat" ? labels.showTree : labels.showFlat}
              </button>
              <button
                type="button"
                className={styles.controlLink}
                data-ui-qr-toggle-classic=""
                onClick={() => setClassicMode(true)}
              >
                {labels.useClassic}
              </button>
            </>
          ) : (
            <button
              type="button"
              className={styles.controlLink}
              data-ui-qr-toggle-classic=""
              onClick={() => setClassicMode(false)}
            >
              {labels.useTree}
            </button>
          )}
        </div>
      ) : null}
    </div>
  );
}
