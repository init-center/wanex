import { existsSync } from "node:fs";
import { homedir } from "node:os";
import { join, parse, win32 } from "node:path";
import { readFile, writeFile } from "node:fs/promises";
import type { AssistantWebApp, LocalStorageConfig } from "@wanex/assistant-host";
import { localSecretNamespace } from "@wanex/assistant-host";
import { resolveLocalSystemService } from "@wanex/assistant-host/system-service";
import { createWanexLocalKeychainSecretStoreFromBinding } from "@wanex/local-credential-store/binding";
import {
  loadWanexDesktopCredentialBinding,
  resolveWanexDesktopCredentialArtifact,
  WANEX_DESKTOP_CREDENTIAL_ARTIFACT_FILE,
} from "./credential-artifact.js";

export function resolveDesktopFullAccessRoots(options?: {
  readonly platform?: NodeJS.Platform;
  readonly homeDir?: string;
  readonly exists?: (candidatePath: string) => boolean;
}): readonly string[] {
  const platform = options?.platform ?? process.platform;
  const homeDir = options?.homeDir ?? homedir();
  const homeRoot = platform === "win32" ? win32.parse(homeDir).root : parse(homeDir).root;
  if (platform !== "win32") return [homeRoot];
  const probe = options?.exists ?? existsSync;
  const roots: string[] = [];
  for (let code = 65; code <= 90; code += 1) {
    const drive = `${String.fromCharCode(code)}:\\`;
    try {
      if (probe(drive)) roots.push(drive);
    } catch {
      // Skip inaccessible drive roots.
    }
  }
  if (homeRoot.length > 0 && !roots.some((root) => root.toLowerCase() === homeRoot.toLowerCase())) {
    roots.unshift(homeRoot);
  }
  return roots;
}

export function desktopProofDiagnostic(operation: string, error?: unknown): void {
  if (error === undefined) {
    console.error(`[wanex-desktop-proof] ${operation}`);
    return;
  }
  const detail = error instanceof Error ? error.message : String(error);
  console.error(`[wanex-desktop-proof] ${operation}: ${detail}`);
}

export async function readProofAssistantDiagnostics(options: {
  readonly proofStep?: string;
  readonly assistant?: AssistantWebApp;
}): Promise<unknown | undefined> {
  const activeAssistant = options.assistant;
  if (options.proofStep !== "lifecycle" || activeAssistant === undefined) {
    return undefined;
  }
  const observed = activeAssistant.controller.snapshot();
  let timeout: ReturnType<typeof setTimeout> | undefined;
  let timedOut = false;
  try {
    const refreshed = await Promise.race([
      activeAssistant.controller.refresh(),
      new Promise<never>((_resolve, reject) => {
        timeout = setTimeout(() => {
          timedOut = true;
          reject(new Error("Assistant diagnostics timed out"));
        }, 2_000);
      }),
    ]);
    return { refreshState: "succeeded", observed, refreshed };
  } catch (error) {
    desktopProofDiagnostic("read-assistant-diagnostics", error);
    return {
      refreshState: timedOut ? "timed_out" : "failed",
      observed,
    };
  } finally {
    if (timeout !== undefined) clearTimeout(timeout);
  }
}

export async function resolveDesktopSystemService(options: {
  readonly isPackaged: boolean;
  readonly resourcesPath: string;
  readonly platform: NodeJS.Platform;
  readonly env: NodeJS.ProcessEnv;
}) {
  if (!options.isPackaged) {
    return await resolveLocalSystemService({
      kind: "installed",
      env: options.env,
    });
  }
  const nativeDir = join(options.resourcesPath, "native");
  const manifest = JSON.parse(
    await readFile(join(nativeDir, "runtime-artifacts.json"), "utf8"),
  ) as unknown;
  return await resolveLocalSystemService({
    kind: "artifact",
    manifest,
    artifactDir: nativeDir,
    checkExecutable: options.platform !== "win32",
  });
}

export async function createDesktopCredentialStore(options: {
  readonly storage: LocalStorageConfig;
  readonly isPackaged: boolean;
  readonly resourcesPath: string;
  readonly credentialDir?: string;
}) {
  const artifactDir = options.isPackaged
    ? join(options.resourcesPath, "credentials")
    : options.credentialDir;
  if (artifactDir === undefined) {
    throw new Error("desktop credential artifact is required outside packaged proof mode");
  }
  const manifest = JSON.parse(
    await readFile(join(artifactDir, WANEX_DESKTOP_CREDENTIAL_ARTIFACT_FILE), "utf8"),
  ) as unknown;
  const artifact = await resolveWanexDesktopCredentialArtifact({
    manifest,
    artifactDir,
  });
  const binding = await loadWanexDesktopCredentialBinding({ artifact });
  return createWanexLocalKeychainSecretStoreFromBinding({
    namespace: localSecretNamespace(options.storage),
    binding,
  });
}

export async function removeProofProviders(
  activeAssistant: AssistantWebApp | undefined,
): Promise<void> {
  if (activeAssistant === undefined) {
    throw new Error("desktop proof Assistant is missing during cleanup");
  }
  const configured = await activeAssistant.providers.listProviders();
  for (const provider of configured.providers) {
    await activeAssistant.providers.removeProvider({
      connectionId: provider.connectionId,
    });
  }
}

export function requiredProofValue(value: string | undefined, label: string): string {
  if (value === undefined || value.trim().length === 0) {
    throw new Error(`desktop proof ${label} is required`);
  }
  return value;
}

export async function writeProofReceipt(
  proofReceiptPath: string | undefined,
  value: unknown,
): Promise<void> {
  if (proofReceiptPath === undefined) return;
  await writeFile(proofReceiptPath, `${JSON.stringify(value, null, 2)}\n`, "utf8");
}
