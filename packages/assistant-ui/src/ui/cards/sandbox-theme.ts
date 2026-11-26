import { useEffect, useState } from "react";
import type { SandboxThemeTokens } from "@wanex/assistant/ui-cards";

export interface ShellAppearance {
  readonly theme: "light" | "dark" | "system";
  readonly resolvedTheme: "light" | "dark";
  readonly palette: string;
}

const FALLBACK_LIGHT: SandboxThemeTokens = {
  theme: "light",
  bg: "#ffffff",
  surface: "#f3f3f0",
  text: "#17181b",
  textMuted: "#4f525a",
  accent: "#2f5bff",
  line: "#d8d9d6",
};

const FALLBACK_DARK: SandboxThemeTokens = {
  theme: "dark",
  bg: "#151619",
  surface: "#1c1d21",
  text: "#f1f1ef",
  textMuted: "#b6b8bd",
  accent: "#7f98ff",
  line: "#333538",
};

function findAppearanceHost(): HTMLElement {
  return (
    document.querySelector<HTMLElement>("[data-ui-assistant-shell]") ??
    document.querySelector<HTMLElement>("[data-ui-product-renderer]") ??
    document.documentElement
  );
}

export function sandboxThemeKey(tokens: SandboxThemeTokens): string {
  return `${tokens.theme}|${tokens.bg}|${tokens.surface}|${tokens.text}|${tokens.textMuted}|${tokens.accent}|${tokens.line}`;
}

export function readActiveShellAppearance(): ShellAppearance {
  if (typeof document === "undefined") {
    return { theme: "light", resolvedTheme: "light", palette: "moon" };
  }
  const shell = findAppearanceHost();
  const rawTheme = shell.dataset.theme ?? document.documentElement.dataset.theme;
  const theme: ShellAppearance["theme"] =
    rawTheme === "light" || rawTheme === "dark" || rawTheme === "system" ? rawTheme : "system";
  const prefersDark =
    typeof window !== "undefined" &&
    typeof window.matchMedia === "function" &&
    window.matchMedia("(prefers-color-scheme: dark)").matches;
  const resolvedTheme: "light" | "dark" =
    theme === "dark" ? "dark" : theme === "light" ? "light" : prefersDark ? "dark" : "light";
  const palette = shell.dataset.palette ?? document.documentElement.dataset.palette ?? "moon";
  return { theme, resolvedTheme, palette };
}

function rgbToConcreteColor(raw: string): string | undefined {
  const trimmed = raw.trim();
  if (!trimmed || trimmed.includes("light-dark(") || trimmed.includes("var(") || trimmed.includes("color-mix(")) {
    return undefined;
  }
  const rgb = /^rgb\(\s*(\d+)\s*,\s*(\d+)\s*,\s*(\d+)\s*\)$/i.exec(trimmed);
  if (rgb) {
    return (
      "#" +
      rgb
        .slice(1)
        .map((n) => Math.max(0, Math.min(255, Number(n))).toString(16).padStart(2, "0"))
        .join("")
    );
  }
  if (/^#[0-9a-f]{3,8}$/i.test(trimmed) || /^rgba?\([^)]+\)$/i.test(trimmed)) {
    return trimmed;
  }
  return undefined;
}

function resolveShellColor(shell: HTMLElement, varName: string, fallback: string): string {
  if (typeof document === "undefined" || typeof getComputedStyle !== "function") return fallback;
  const probe = document.createElement("span");
  probe.style.position = "absolute";
  probe.style.visibility = "hidden";
  probe.style.pointerEvents = "none";
  probe.style.color = `var(${varName})`;
  shell.appendChild(probe);
  try {
    const computed = getComputedStyle(probe).color;
    return rgbToConcreteColor(computed) ?? fallback;
  } catch {
    return fallback;
  } finally {
    probe.remove();
  }
}

export function readLunarSandboxTheme(): SandboxThemeTokens {
  const appearance = readActiveShellAppearance();
  const base = appearance.resolvedTheme === "dark" ? FALLBACK_DARK : FALLBACK_LIGHT;
  if (typeof document === "undefined" || typeof getComputedStyle !== "function") {
    return base;
  }
  const shell = findAppearanceHost();
  return {
    theme: appearance.resolvedTheme,
    bg: resolveShellColor(shell, "--sheet", base.bg),
    surface: resolveShellColor(shell, "--tray", base.surface),
    text: resolveShellColor(shell, "--text", base.text),
    textMuted: resolveShellColor(shell, "--text-2", base.textMuted),
    accent: resolveShellColor(shell, "--accent", base.accent),
    line: resolveShellColor(shell, "--line-strong", base.line),
  };
}

export function useLunarSandboxTheme(): SandboxThemeTokens {
  const [tokens, setTokens] = useState<SandboxThemeTokens>(() => readLunarSandboxTheme());

  useEffect(() => {
    const update = () => {
      const next = readLunarSandboxTheme();
      setTokens((prev) => (sandboxThemeKey(prev) === sandboxThemeKey(next) ? prev : next));
    };
    update();
    if (typeof document === "undefined") return;
    let observedShell: HTMLElement | null = null;
    const attrObserver =
      typeof MutationObserver === "function" ? new MutationObserver(update) : undefined;
    const attachAttrObservers = () => {
      if (!attrObserver) return;
      const nextShell = findAppearanceHost();
      if (nextShell === observedShell) return;
      attrObserver.disconnect();
      observedShell = nextShell;
      attrObserver.observe(nextShell, {
        attributes: true,
        attributeFilter: ["data-theme", "data-palette"],
      });
      if (nextShell !== document.documentElement) {
        attrObserver.observe(document.documentElement, {
          attributes: true,
          attributeFilter: ["data-theme", "data-palette"],
        });
      }
    };
    attachAttrObservers();
    // If the assistant shell wasn't mounted yet when this hook initialized,
    // wait for it to attach so we switch from root fallback to the real shell immediately.
    const mountObserver =
      typeof MutationObserver === "function" &&
      !document.querySelector("[data-ui-assistant-shell]") &&
      document.body
        ? new MutationObserver(() => {
            if (!document.querySelector("[data-ui-assistant-shell]")) return;
            attachAttrObservers();
            update();
            mountObserver?.disconnect();
          })
        : undefined;
    mountObserver?.observe(document.body, { childList: true, subtree: true });
    const media =
      typeof window !== "undefined" && typeof window.matchMedia === "function"
        ? window.matchMedia("(prefers-color-scheme: dark)")
        : undefined;
    media?.addEventListener?.("change", update);
    return () => {
      attrObserver?.disconnect();
      mountObserver?.disconnect();
      media?.removeEventListener?.("change", update);
    };
  }, []);

  return tokens;
}
