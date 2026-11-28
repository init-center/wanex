import type { BrowserWindow } from "electron";
import { writeFile } from "node:fs/promises";
import { performance } from "node:perf_hooks";
import { waitForDesktopInteractive } from "../renderer/startup.js";
import { requiredWanexDesktopPackagedProofStep, runWanexDesktopPackagedRendererProof, DesktopRendererProofError } from "./embedded/packaged-renderer-proof.js";
import { WANEX_DESKTOP_PROOF_REMOTE_CREDENTIAL } from "./embedded/proof-contract.js";
import type { DesktopAcceptanceRuntime } from "./runtime.js";

interface StartupTimings {
  readonly appReadyAt: number; readonly prerequisitesStartedAt: number; readonly artifactVerifiedAt: number;
  readonly credentialResolvedAt: number; readonly prerequisitesReadyAt: number; readonly hostReadyAt: number;
  readonly rendererReadyAt: number; readonly targetId?: string;
}

export async function runPackagedAcceptance(options: {
  readonly activeWindow: BrowserWindow; readonly timings: StartupTimings; readonly processStartedAt: number;
  readonly proofStep: string | undefined; readonly proofProviderBaseUrl: string | undefined;
  readonly proofProviderCredential: string | undefined; readonly proofRemoteServerUrl: string | undefined;
  readonly proofRemoteProfileId: string | undefined; readonly proofRemoteProfileName: string | undefined;
  readonly proofNormalScreenshotPath: string | undefined; readonly proofNarrowScreenshotPath: string | undefined;
  readonly acceptance: DesktopAcceptanceRuntime | undefined; readonly lifecycle: { close(): Promise<void> };
  readonly removeProofProviders: () => Promise<void>; readonly writeProofReceipt: (value: unknown) => Promise<void>;
  readonly setPhase: (value: string) => void; readonly finish: () => void;
}): Promise<void> {
  const { activeWindow, timings, processStartedAt, proofStep, proofProviderBaseUrl, proofProviderCredential,
    proofRemoteServerUrl, proofRemoteProfileId, proofRemoteProfileName, proofNormalScreenshotPath,
    proofNarrowScreenshotPath, acceptance, lifecycle, removeProofProviders, writeProofReceipt, setPhase, finish } = options;
  const acceptancePolicy = acceptance?.policy;
  acceptance?.present(activeWindow);
  const rendererStartupMs = (await activeWindow.webContents.executeJavaScript(
    `(${waitForDesktopInteractive.toString()})(20000)`,
    true,
  )) as import("../renderer/startup.js").DesktopRendererStartupTimings;
  const interactiveAt = performance.now();
  const step = requiredWanexDesktopPackagedProofStep(proofStep);
  const renderer = await runWanexDesktopPackagedRendererProof({
    window: activeWindow,
    step,
    ...(proofProviderBaseUrl === undefined
      ? {}
      : { providerBaseUrl: proofProviderBaseUrl }),
    ...(proofProviderCredential === undefined
      ? {}
      : { providerCredential: proofProviderCredential }),
    ...(proofRemoteServerUrl === undefined
      ? {}
      : { remoteServerUrl: proofRemoteServerUrl }),
    ...(step === "relaunch-remote-assistant" ||
    step === "relaunch-remote-assistant-restore" ||
    step === "relaunch-remote-media" ||
    step === "relaunch-remote-media-restore"
      ? { remoteCredential: WANEX_DESKTOP_PROOF_REMOTE_CREDENTIAL }
      : {}),
    ...(proofRemoteProfileId === undefined
      ? {}
      : { remoteProfileId: proofRemoteProfileId }),
    ...(proofRemoteProfileName === undefined
      ? {}
      : { remoteProfileName: proofRemoteProfileName }),
    ...(step === "relaunch-remote-media" ||
    step === "relaunch-remote-media-restore"
      ? {
          probeResourceCapability: async (url: string) => {
            const response = await activeWindow.webContents.session.fetch(url, {
              method: "HEAD",
              cache: "no-store",
            });
            return response.status;
          },
        }
      : {}),
  });
  if (!renderer.ok) throw new DesktopRendererProofError(renderer);
  process.stdout.write("WANEX_DESKTOP_PROOF_RENDERER_COMPLETED\n");
  let screenshots;
  if (step === "lifecycle") {
    activeWindow.webContents.setBackgroundThrottling(false);
    try {
      setPhase("normal_screenshot");
      activeWindow.setContentSize(1280, 748, false);
      process.stdout.write("WANEX_DESKTOP_PROOF_NORMAL_PAINT_STARTED\n");
      await waitForRendererPaint(activeWindow);
      process.stdout.write("WANEX_DESKTOP_PROOF_NORMAL_CAPTURE_STARTED\n");
      const normalScreenshot = await captureProofScreenshot(
        activeWindow, acceptancePolicy?.mode === "background",
        requiredProofValue(proofNormalScreenshotPath, "normal screenshot path"),
      );

      setPhase("narrow_screenshot");
      activeWindow.setContentSize(760, 748, false);
      process.stdout.write("WANEX_DESKTOP_PROOF_NARROW_PAINT_STARTED\n");
      await waitForRendererPaint(activeWindow);
      process.stdout.write("WANEX_DESKTOP_PROOF_NARROW_CAPTURE_STARTED\n");
      const narrowScreenshot = await captureProofScreenshot(
        activeWindow, acceptancePolicy?.mode === "background",
        requiredProofValue(proofNarrowScreenshotPath, "narrow screenshot path"),
      );
      screenshots = { normal: normalScreenshot, narrow: narrowScreenshot };
    } finally {
      if (!activeWindow.webContents.isDestroyed()) {
        activeWindow.webContents.setBackgroundThrottling(acceptancePolicy?.mode !== "background");
      }
    }
  }
  setPhase("proof_cleanup");
  process.stdout.write("WANEX_DESKTOP_PROOF_CLEANUP_STARTED\n");
  if (step === "lifecycle") await removeProofProviders();
  const shutdownStartedAt = performance.now();
  process.stdout.write("WANEX_DESKTOP_PROOF_SHUTDOWN_STARTED\n");
  await lifecycle.close();
  process.stdout.write("WANEX_DESKTOP_PROOF_SHUTDOWN_COMPLETED\n");
  const stoppedAt = performance.now();
  await writeProofReceipt({
    kind: "wanex.desktop.runtime-receipt",
    ok: true,
    proofStep: step,
    ...(timings.targetId === undefined ? {} : { target: timings.targetId }),
    renderer,
    ...(screenshots === undefined ? {} : { screenshots }),
    privacy: {
      exposesStorePath: false,
      exposesServiceBinaryPath: false,
      exposesSecrets: false,
      exposesRawStorageClient: false,
      exposesElectronApi: false,
    },
    timingsMs: {
      processToAppReady: elapsed(processStartedAt, timings.appReadyAt),
      windowInitialization: elapsed(
        timings.appReadyAt,
        timings.prerequisitesStartedAt,
      ),
      artifactVerification: elapsed(
        timings.prerequisitesStartedAt,
        timings.artifactVerifiedAt,
      ),
      credentialResolution: elapsed(
        timings.prerequisitesStartedAt,
        timings.credentialResolvedAt,
      ),
      startupPrerequisites: elapsed(
        timings.prerequisitesStartedAt,
        timings.prerequisitesReadyAt,
      ),
      hostStartup: elapsed(timings.prerequisitesReadyAt, timings.hostReadyAt),
      rendererNavigation: elapsed(
        timings.hostReadyAt,
        timings.rendererReadyAt,
      ),
      rendererInteractive: elapsed(timings.rendererReadyAt, interactiveAt),
      journeyPreparation: renderer.timingsMs.journeyPreparation,
      conversationSettlement: renderer.timingsMs.conversationSettlement,
      rendererPostSettlement: renderer.timingsMs.rendererPostSettlement,
      shutdown: elapsed(shutdownStartedAt, stoppedAt),
      interactiveTotal: elapsed(processStartedAt, interactiveAt),
      proofTotal: elapsed(processStartedAt, stoppedAt),
    },
    rendererStartupMs,
    ...(acceptance === undefined ? {} : { acceptance: acceptance.snapshot() }),
  });
  finish();
}

async function waitForRendererPaint(
  activeWindow: BrowserWindow,
): Promise<void> {
  await activeWindow.webContents.executeJavaScript(
    "new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)))",
    true,
  );
}

async function captureProofScreenshot(
  activeWindow: BrowserWindow,
  stayHidden: boolean,
  path: string,
): Promise<{
  readonly contentWidth: number;
  readonly contentHeight: number;
  readonly pixelWidth: number;
  readonly pixelHeight: number;
  readonly scaleFactor: number;
  readonly bytes: number;
  readonly nonBlank: boolean;
}> {
  let screenshot = await activeWindow.webContents.capturePage(undefined, { stayHidden });
  let bitmap = screenshot.toBitmap();
  for (let attempt = 1; !hasVisiblePixelVariation(bitmap) && attempt < 5; attempt += 1) {
    await new Promise((resolve) => setTimeout(resolve, 100));
    await waitForRendererPaint(activeWindow);
    screenshot = await activeWindow.webContents.capturePage(undefined, { stayHidden });
    bitmap = screenshot.toBitmap();
  }
  const png = screenshot.toPNG();
  const size = screenshot.getSize();
  const contentSize = activeWindow.getContentSize();
  const contentWidth = contentSize[0] ?? 0;
  const contentHeight = contentSize[1] ?? 0;
  if (contentWidth <= 0 || contentHeight <= 0) {
    throw new Error("desktop Assistant content size is invalid");
  }
  const evidence = {
    contentWidth,
    contentHeight,
    pixelWidth: size.width,
    pixelHeight: size.height,
    scaleFactor: round(size.width / contentWidth),
    bytes: png.byteLength,
    nonBlank: hasVisiblePixelVariation(bitmap),
  };
  if (!evidence.nonBlank) {
    throw new Error("desktop Assistant screenshot is blank");
  }
  await writeFile(path, png);
  return evidence;
}

function requiredProofValue(value: string | undefined, label: string): string {
  if (!value?.trim()) throw new Error(`desktop proof ${label} is required`);
  return value;
}

function elapsed(start: number, end: number): number {
  return round(end - start);
}

function round(value: number): number {
  return Math.round(value * 100) / 100;
}

function hasVisiblePixelVariation(bitmap: Buffer): boolean {
  if (bitmap.byteLength < 8) return false;
  const first = bitmap.subarray(0, 4);
  for (let offset = 4; offset + 3 < bitmap.byteLength; offset += 4) {
    if (
      bitmap[offset] !== first[0] ||
      bitmap[offset + 1] !== first[1] ||
      bitmap[offset + 2] !== first[2] ||
      bitmap[offset + 3] !== first[3]
    ) {
      return true;
    }
  }
  return false;
}
