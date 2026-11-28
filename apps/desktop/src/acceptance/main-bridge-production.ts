import type { DesktopProofEnvironment } from "./main-bridge.js";

/**
 * Production build replacement for `./main-bridge.ts`.
 * Strips the 10.5K LOC acceptance harness and proof environment hooks out of
 * production Desktop `main.cjs` while keeping proof builds opt-in via build options.
 */
export function readDesktopProofEnvironment(_env: NodeJS.ProcessEnv): DesktopProofEnvironment {
  return {};
}

export function resolveDesktopAcceptancePolicy(_env: NodeJS.ProcessEnv): undefined {
  return undefined;
}

export class DesktopAcceptanceRuntime {
  constructor() {
    throw new Error("Desktop acceptance runtime is excluded from production builds");
  }
}

export const WANEX_DESKTOP_PLUGIN_PROOF_EXPECTED = {
  pluginId: "",
  v2Version: "",
} as const;

export async function runPackagedAcceptance(): Promise<never> {
  throw new Error("Desktop acceptance harness is excluded from production builds");
}

export function createWanexDesktopProofFailureReceipt(): Record<string, unknown> {
  return {};
}

export function desktopProofClientLanguages(languages: readonly string[]): readonly string[] {
  return languages;
}

export async function prepareDesktopProofLanguage(): Promise<void> {}

export function createDesktopExtensionProofComposition(): never {
  throw new Error("Desktop extension proof composition is excluded from production builds");
}

export function createDesktopExtensionProofSelectionQueue(): undefined {
  return undefined;
}
