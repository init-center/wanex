#!/usr/bin/env node
import { parseDesktopProofOptions, acceptanceEnvironment } from "./acceptance/plan.mjs";
import { assertDesktopIsolationEvidence } from "./acceptance/evidence.mjs";
export { assertDesktopIsolationEvidence } from "./acceptance/evidence.mjs";
import { execFile, spawn } from "node:child_process";
import { createHash, randomUUID } from "node:crypto";
import {
  chmod,
  cp,
  lstat,
  mkdir,
  mkdtemp,
  readFile,
  readdir,
  readlink,
  rm,
  stat,
  writeFile,
} from "node:fs/promises";
import { tmpdir } from "node:os";
import { basename, isAbsolute, join, relative, resolve } from "node:path";
import { promisify } from "node:util";
import { createRequire } from "node:module";
import {
  auditPackagedDesktop,
  distributionRoot,
  credentialArtifactDir,
  nativeArtifactDir,
  packageDesktop,
  packageOutputDir,
  packagedExecutable,
  desktopResourcesDir,
  workspaceRoot,
} from "./build.mjs";
import {
  summarizeDesktopSamples,
} from "./metrics.mjs";
import { listenDesktopProofProvider, seedDesktopDirectImage } from "./provider-fixture.mjs";
import { createDesktopPluginProofFixtures } from "./plugin-fixture.mjs";
import { createPackagedServer } from "./packaged-server.mjs";
import { writeDesktopFailureReport } from "./proof/failure-report.mjs";
import {
  WANEX_DESKTOP_PROOF_INITIAL_MODEL_ID,
  WANEX_DESKTOP_PROOF_CANCEL_PARTIAL_RESPONSE,
  WANEX_DESKTOP_PROOF_CANCEL_REGENERATE_TEXT,
  WANEX_DESKTOP_PROOF_IMAGE_GENERATION_MODEL_ID,
  WANEX_DESKTOP_PROOF_IMAGE_GENERATION_PROMPT,
  WANEX_DESKTOP_PROOF_IMAGE_GENERATION_TEXT,
  WANEX_DESKTOP_PROOF_IMAGE_EDIT_PROMPT,
  WANEX_DESKTOP_PROOF_IMAGE_UNDERSTANDING_DESCRIPTION,
  WANEX_DESKTOP_PROOF_IMAGE_UNDERSTANDING_MODEL_ID,
  WANEX_DESKTOP_PROOF_MULTIMODAL_TEXT,
  WANEX_DESKTOP_PROOF_GOAL_CRITERION,
  WANEX_DESKTOP_PROOF_GOAL_FINAL_RESPONSE,
  WANEX_DESKTOP_PROOF_GOAL_FINAL_VERIFICATION_REASON,
  WANEX_DESKTOP_PROOF_GOAL_FIRST_RESPONSE,
  WANEX_DESKTOP_PROOF_GOAL_FIRST_VERIFICATION_REASON,
  WANEX_DESKTOP_PROOF_GOAL_OBJECTIVE,
  WANEX_DESKTOP_PROOF_GUIDED_CHILD_RESPONSE,
  WANEX_DESKTOP_PROOF_GUIDED_FOLLOW_UP_TEXT,
  WANEX_DESKTOP_PROOF_GUIDED_PARENT_PARTIAL_RESPONSE,
  WANEX_DESKTOP_PROOF_GUIDED_PARENT_RESPONSE,
  WANEX_DESKTOP_PROOF_GUIDED_PARENT_TEXT,
  WANEX_DESKTOP_PROOF_GUIDED_RELEASE_MARKER,
  WANEX_DESKTOP_PROOF_PLAN_REQUEST,
  WANEX_DESKTOP_PROOF_PLAN_RESPONSE,
  WANEX_DESKTOP_PROOF_PLAN_STEP_TITLE,
  WANEX_DESKTOP_PROOF_PLAN_SUMMARY,
  WANEX_DESKTOP_PROOF_PLAN_TITLE,
  WANEX_DESKTOP_PROOF_REGENERATED_RESPONSE,
  WANEX_DESKTOP_PROOF_RELAUNCH_MODEL_ID,
  WANEX_DESKTOP_PROOF_SIDE_QUERY_ANSWER,
  WANEX_DESKTOP_PROOF_SIDE_QUERY_PARENT_PARTIAL_RESPONSE,
  WANEX_DESKTOP_PROOF_SIDE_QUERY_PARENT_RESPONSE,
  WANEX_DESKTOP_PROOF_SIDE_QUERY_PARENT_TEXT,
  WANEX_DESKTOP_PROOF_SIDE_QUERY_QUESTION,
  WANEX_DESKTOP_PROOF_SIDE_QUERY_RELEASE_MARKER,
  WANEX_DESKTOP_PROOF_SCHEDULE_HOLD_MS,
  WANEX_DESKTOP_PROOF_SCHEDULE_INTERVAL_SECONDS,
  WANEX_DESKTOP_PROOF_SCHEDULE_PARTIAL_RESPONSE,
  WANEX_DESKTOP_PROOF_SCHEDULE_PROMPT,
  WANEX_DESKTOP_PROOF_SCHEDULE_RELEASE_MARKER,
  WANEX_DESKTOP_PROOF_SCHEDULE_RESTORED_RESPONSE,
  WANEX_DESKTOP_PROOF_SCHEDULE_RESPONSE,
  WANEX_DESKTOP_PROOF_TEAM_MESSAGE,
  WANEX_DESKTOP_PROOF_REMOTE_PROFILE_ID,
  WANEX_DESKTOP_PROOF_REMOTE_PROFILE_NAME,
  WANEX_DESKTOP_PROOF_REMOTE_ASSISTANT_MODEL_ID,
  WANEX_DESKTOP_PROOF_REMOTE_ASSISTANT_RELEASE_MARKER,
  WANEX_DESKTOP_PROOF_REMOTE_MULTIMODAL_RESPONSE,
  WANEX_DESKTOP_PROOF_SELECTED_MODEL_ID,
} from "../src/acceptance/embedded/proof-contract.ts";

const execFileAsync = promisify(execFile);
const require = createRequire(import.meta.url);

const DESKTOP_PROOF_ENVIRONMENT_KEYS = [
  "WANEX_DESKTOP_ACCEPTANCE_MODE",
  "WANEX_DESKTOP_ACCEPTANCE_SUITE",
  "WANEX_DESKTOP_E2E_EXECUTABLE",
  "WANEX_DESKTOP_E2E_OUTPUT",
  "WANEX_DESKTOP_PROOF_RECEIPT",
  "WANEX_DESKTOP_PROOF_NORMAL_SCREENSHOT",
  "WANEX_DESKTOP_PROOF_NARROW_SCREENSHOT",
  "WANEX_DESKTOP_PROOF_USER_DATA",
  "WANEX_DESKTOP_PROOF_PROFILE_ID",
  "WANEX_DESKTOP_PROOF_STEP",
  "WANEX_DESKTOP_PROOF_PROVIDER_BASE_URL",
  "WANEX_DESKTOP_PROOF_PROVIDER_CREDENTIAL",
  "WANEX_DESKTOP_PROOF_REMOTE_SERVER_URL",
  "WANEX_DESKTOP_PROOF_REMOTE_CREDENTIAL",
  "WANEX_DESKTOP_PROOF_REMOTE_PROFILE_ID",
  "WANEX_DESKTOP_PROOF_REMOTE_PROFILE_NAME",
  "WANEX_DESKTOP_PROOF_REMOTE_PROJECT_ID",
  "WANEX_DESKTOP_PROOF_EXTENSION_SELECTIONS",
];

if (import.meta.main) {
  const options = parseDesktopProofOptions(process.argv.slice(2));
  const receipt = await proveDesktop(options);
  process.stdout.write(`${JSON.stringify(receipt, null, 2)}\n`);
}

export function assertCanonicalProofArgs(args) { parseDesktopProofOptions(args); }

export async function proveDesktop(options = parseDesktopProofOptions([])) {
  const proofRoot = await mkdtemp(join(tmpdir(), "Wanex 桌面 证明-"));
  const userDataDir = join(proofRoot, "用户 数据");
  const proofCredential = `wanex-desktop-proof-${randomUUID()}`;
  const provider = await listenDesktopProofProvider({
    credential: proofCredential,
  });
  let packagedServer;
  let activeProviderRequestOffset = 0;
  let accepted = false;
  try {
    const buildReceipt = options.suite === "integration" ? await packageDesktop() : await reuseDesktopProofPackage();
    const installed = await materializeInstalledDesktop({
      sourcePackageDir: buildReceipt.packaged.packageDir,
      installationRoot: join(proofRoot, "已安装 Wanex Desktop"),
    });
    await auditPackagedDesktop({
      packageDir: installed.packageDir,
      stagedNativeDir: nativeArtifactDir,
      stagedCredentialDir: credentialArtifactDir,
    });
    const sourceImmutable = await hashImmutableResources(
      buildReceipt.packaged.packageDir,
    );
    const immutableBefore = await hashImmutableResources(installed.packageDir);
    if (JSON.stringify(immutableBefore) !== JSON.stringify(sourceImmutable)) {
      throw new Error("installed Desktop immutable resources differ");
    }
    const executable = packagedExecutable(installed.packageDir);
    const pluginFixtures = await createDesktopPluginProofFixtures({
      root: join(proofRoot, "plugin-fixtures"),
    });
    packagedServer = await createPackagedServer({
      provider: {
        baseUrl: provider.baseUrl,
        credential: proofCredential,
      },
    });
    const samples = [];
    let retainedScreenshot;
    for (let index = 0; index < options.sampleCount; index += 1) {
      const receiptPath = join(proofRoot, `runtime-receipt-${index}.json`);
      const normalScreenshotPath = join(
        proofRoot,
        `desktop-normal-${index}.png`,
      );
      const narrowScreenshotPath = join(
        proofRoot,
        `desktop-narrow-${index}.png`,
      );
      const requestOffset = provider.requests.length;
      activeProviderRequestOffset = requestOffset;
      const measured = await measureDesktopSample(
        () =>
          run(
            executable,
            {
              ...acceptanceEnvironment({}, { userDataPath: userDataDir, suite: options.suite, interactive: options.interactive }),
              WANEX_DESKTOP_PROOF_RECEIPT: receiptPath,
              WANEX_DESKTOP_PROOF_NORMAL_SCREENSHOT: normalScreenshotPath,
              WANEX_DESKTOP_PROOF_NARROW_SCREENSHOT: narrowScreenshotPath,
              WANEX_DESKTOP_PROOF_USER_DATA: userDataDir,
              WANEX_DESKTOP_PROOF_PROFILE_ID: `proof-${index}`,
              WANEX_DESKTOP_PROOF_STEP: "lifecycle",
              WANEX_DESKTOP_PROOF_PROVIDER_BASE_URL: provider.baseUrl,
              WANEX_DESKTOP_PROOF_PROVIDER_CREDENTIAL: proofCredential,
            },
            60_000,
            receiptPath,
          ),
        () => assertNoOwnedProcess(userDataDir),
      );
      const runtime = JSON.parse(await readFile(receiptPath, "utf8"));
      assertRuntimeReceipt(runtime);
      assertDesktopIsolationEvidence(runtime.acceptance, options);
      assertProviderFixtureRequests(provider.requests.slice(requestOffset));
      const normalScreenshot = await readFile(normalScreenshotPath);
      const narrowScreenshot = await readFile(narrowScreenshotPath);
      if (
        normalScreenshot.byteLength !== runtime.screenshots.normal.bytes ||
        narrowScreenshot.byteLength !== runtime.screenshots.narrow.bytes
      ) {
        throw new Error("Desktop screenshot receipt differs from files");
      }
      retainedScreenshot = {
        normal: normalScreenshot,
        narrow: narrowScreenshot,
      };
      const failureEvidence = `${measured.output.stderr}\n${JSON.stringify(runtime)}`;
      if (
        /EPERM[\s\S]{0,160}rename|rename[\s\S]{0,160}EPERM/i.test(
          failureEvidence,
        )
      ) {
        throw new Error("Desktop emitted an EPERM rename failure");
      }
      samples.push({
        index,
        temperature: index === 0 ? "cold" : "warm",
        runtime,
        wallTimeMs: measured.wallTimeMs,
      });
    }
    activeProviderRequestOffset = provider.requests.length;
    const relaunch = options.suite === "performance" ? undefined : await proveDesktopRelaunchJourneys({
      packageDir: installed.packageDir,
      executable,
      proofRoot,
      userDataDir,
      provider,
      credential: proofCredential,
      plugins: pluginFixtures,
      packagedServer,
      acceptance: options,
    });
    const immutableAfter = await hashImmutableResources(installed.packageDir);
    if (JSON.stringify(immutableAfter) !== JSON.stringify(immutableBefore)) {
      throw new Error("packaged Desktop immutable resources changed");
    }
    if (retainedScreenshot === undefined) {
      throw new Error("Desktop proof did not capture a screenshot");
    }
    const screenshotPrefix = options.suite === "integration" ? "desktop-proof" : `desktop-${options.suite}`;
    const normalScreenshotFile = `${screenshotPrefix}-normal.png`;
    const narrowScreenshotFile = `${screenshotPrefix}-narrow.png`;
    await writeFile(
      join(distributionRoot, normalScreenshotFile),
      retainedScreenshot.normal,
    );
    await writeFile(
      join(distributionRoot, narrowScreenshotFile),
      retainedScreenshot.narrow,
    );
    const receipt = {
      kind: "wanex.desktop.proof-receipt",
      ok: true,
      host: { platform: process.platform, arch: process.arch },
      pathCase: { spaces: true, nonAscii: true },
      staging: buildReceipt.staging,
      credential: buildReceipt.credential,
      packaged: {
        ...buildReceipt.packaged,
        packageDir: undefined,
      },
      installed: {
        externalToWorkspace: installed.externalToWorkspace,
        packageFileCount: installed.packageFileCount,
        packageBytes: installed.packageBytes,
        packageShapeVerified: installed.packageShapeVerified,
        executedFromInstalledCopy: true,
      },
      immutableResources: immutableAfter,
      screenshots: {
        normal: {
          file: normalScreenshotFile,
          bytes: retainedScreenshot.normal.byteLength,
          sha256: createHash("sha256")
            .update(retainedScreenshot.normal)
            .digest("hex"),
        },
        narrow: {
          file: narrowScreenshotFile,
          bytes: retainedScreenshot.narrow.byteLength,
          sha256: createHash("sha256")
            .update(retainedScreenshot.narrow)
            .digest("hex"),
        },
      },
      sampleCount: samples.length,
      samples,
      acceptance: { suite: options.suite, mode: options.interactive ? "interactive" : "background",
        systemEffects: "controlled",
        foregroundPerformance: options.suite === "performance", nativeClipboardVerified: relaunch?.steps.find(item => item.step === "relaunch-chat")?.runtime.renderer.nativeClipboardVerified === true,
        nativeWindowVerified: relaunch?.steps.find(item => item.step === "relaunch-chat")?.runtime.renderer.nativeWindowVerified === true },
      ...(options.suite === "performance" ? { summary: summarizeDesktopSamples(samples) } : {}),
      ...(relaunch === undefined ? {} : { relaunch, schedule: relaunch.schedule }),
      providerFixture: {
        requestCount: provider.requests.length,
        allAuthorized: provider.requests.every((request) => request.authorized),
        models: [
          ...new Set(provider.requests.map((request) => request.model)),
        ].sort(),
      },
      realDesktopDocument: true,
      screenshotsNonBlank: true,
      noEpermRename: true,
      noOwnedProcessAfterRun: true,
    };
    if (JSON.stringify(receipt).includes(proofCredential)) {
      throw new Error("Desktop proof receipt leaked the Provider credential");
    }
    await writeFile(
      join(distributionRoot, options.suite === "integration" ? "desktop-report.json" : `desktop-${options.suite}-report.json`),
      `${JSON.stringify(receipt, null, 2)}\n`,
      "utf8",
    );
    accepted = true;
    return receipt;
  } catch (error) {
    await writeDesktopFailureReport({
      error,
      proofRoot,
      providerRequests: provider.requests.slice(activeProviderRequestOffset),
      providerResponses: provider.responses.slice(activeProviderRequestOffset),
      fileName: options.suite === "integration" ? "desktop-report.json" : `desktop-${options.suite}-report.json`,
    });
    throw error;
  } finally {
    if (!accepted) console.error(`Desktop proof artifacts preserved: ${proofRoot}`);
    await Promise.all([
      provider.close(),
      packagedServer?.close(),
      ...(accepted ? [removeDesktopProofRoot(proofRoot)] : []),
    ]);
  }
}

export async function removeDesktopProofRoot(root) {
  if (process.platform !== "win32") {
    await makeProofTreeOwnerWritable(root);
  }
  await rm(root, { recursive: true, force: true });
}

export async function materializeInstalledDesktop(options) {
  const sourcePackageDir = resolve(options.sourcePackageDir);
  const installationRoot = resolve(options.installationRoot);
  assertOutsideWorkspace(installationRoot);
  if (isPathInsideOrEqual(installationRoot, sourcePackageDir)) {
    throw new Error(
      "Desktop installation root must not contain its source package",
    );
  }
  await rm(installationRoot, { recursive: true, force: true });
  await mkdir(installationRoot, { recursive: true });
  const installedPackageDir = join(
    installationRoot,
    basename(sourcePackageDir),
  );
  await cp(sourcePackageDir, installedPackageDir, {
    recursive: true,
    verbatimSymlinks: true,
  });
  const verification = await verifyInstalledDesktopCopy({
    sourcePackageDir,
    installedPackageDir,
  });
  return {
    packageDir: installedPackageDir,
    externalToWorkspace: true,
    packageFileCount: verification.packageFileCount,
    packageBytes: verification.packageBytes,
    packageShapeVerified: true,
  };
}

export async function verifyInstalledDesktopCopy(options) {
  const sourcePackageDir = resolve(options.sourcePackageDir);
  const installedPackageDir = resolve(options.installedPackageDir);
  assertOutsideWorkspace(installedPackageDir);
  const [sourceFiles, installedFiles] = await Promise.all([
    listPackageFileMetadata(sourcePackageDir),
    listPackageFileMetadata(installedPackageDir),
  ]);
  if (JSON.stringify(sourceFiles) !== JSON.stringify(installedFiles)) {
    throw new Error(
      "installed Desktop package differs from its source package",
    );
  }
  return {
    packageFileCount: installedFiles.length,
    packageBytes: installedFiles.reduce((total, file) => total + file.bytes, 0),
  };
}

async function listPackageFileMetadata(root, current = root) {
  const files = [];
  for (const entry of await readdir(current, { withFileTypes: true })) {
    const path = join(current, entry.name);
    if (entry.isDirectory()) {
      files.push(...(await listPackageFileMetadata(root, path)));
      continue;
    }
    const file = await lstat(path);
    if (file.isSymbolicLink()) {
      const target = await readlink(path);
      const targetStatus = await stat(path);
      files.push({
        path: relative(root, path).replaceAll("\\", "/"),
        kind: "symlink",
        target,
        bytes: targetStatus.size,
      });
      continue;
    }
    if (!file.isFile()) {
      throw new Error(`Desktop package contains a non-file entry: ${path}`);
    }
    files.push({
      path: relative(root, path).replaceAll("\\", "/"),
      kind: "file",
      bytes: file.size,
    });
  }
  return files.sort((left, right) => left.path.localeCompare(right.path));
}

function assertOutsideWorkspace(path) {
  if (isPathInsideOrEqual(path, workspaceRoot)) {
    throw new Error(
      "Desktop installation path must be outside the source workspace",
    );
  }
}

function isPathInsideOrEqual(path, root) {
  const fromRoot = relative(resolve(root), resolve(path));
  return (
    fromRoot === "" ||
    (fromRoot !== ".." &&
      !fromRoot.startsWith(`..${pathSeparator()}`) &&
      !isAbsolute(fromRoot))
  );
}

function pathSeparator() {
  return process.platform === "win32" ? "\\" : "/";
}

async function makeProofTreeOwnerWritable(path) {
  try {
    await chmod(path, 0o700);
  } catch (error) {
    if (error?.code === "ENOENT") return;
    throw error;
  }
  const entries = await readdir(path, { withFileTypes: true });
  await Promise.all(
    entries.map(async (entry) => {
      const child = join(path, entry.name);
      if (entry.isDirectory()) {
        await makeProofTreeOwnerWritable(child);
      } else if (entry.isFile()) {
        await chmod(child, 0o600);
      }
    }),
  );
}

export async function proveDesktopRelaunchJourneys(options) {
  const profileId = "proof-relaunch";
  const steps = [];
  let cleanupRequired = true;
  let journeyFailure;
  try {
    await runRelaunchStep("relaunch-configure", {
      WANEX_DESKTOP_PROOF_PROVIDER_BASE_URL: options.provider.baseUrl,
      WANEX_DESKTOP_PROOF_PROVIDER_CREDENTIAL: options.credential,
    });
    const nativeDir = join(desktopResourcesDir(options.packageDir), "native");
    const manifest = JSON.parse(await readFile(join(nativeDir, "runtime-artifacts.json"), "utf8"));
    const target = manifest.targets.find((item) => item.platform === process.platform && item.arch === process.arch);
    if (!target) throw new Error("Direct image fixture packaged native target is missing");
    const directImage = await seedDesktopDirectImage({ userDataDir: options.userDataDir, profileId,
      serviceBin: join(nativeDir, ...target.systemService.path.split("/")) });
    await writeFile(join(options.proofRoot, "direct-image-fixture.json"), JSON.stringify(directImage));
    await runRelaunchStep("relaunch-chat");
    if (options.acceptance?.suite !== "native") {
    await runRelaunchStep("relaunch-remote-assistant", {
      WANEX_DESKTOP_PROOF_REMOTE_SERVER_URL: options.packagedServer.serverUrl,
      WANEX_DESKTOP_PROOF_REMOTE_PROFILE_ID:
        WANEX_DESKTOP_PROOF_REMOTE_PROFILE_ID,
      WANEX_DESKTOP_PROOF_REMOTE_PROFILE_NAME:
        WANEX_DESKTOP_PROOF_REMOTE_PROFILE_NAME,
      NODE_EXTRA_CA_CERTS: options.packagedServer.caPath,
    });
    await runRelaunchStep("relaunch-remote-assistant-restore", {
      WANEX_DESKTOP_PROOF_REMOTE_SERVER_URL: options.packagedServer.serverUrl,
      WANEX_DESKTOP_PROOF_REMOTE_PROFILE_ID:
        WANEX_DESKTOP_PROOF_REMOTE_PROFILE_ID,
      WANEX_DESKTOP_PROOF_REMOTE_PROFILE_NAME:
        WANEX_DESKTOP_PROOF_REMOTE_PROFILE_NAME,
      NODE_EXTRA_CA_CERTS: options.packagedServer.caPath,
    });
    await runRelaunchStep("relaunch-remote-media", {
      WANEX_DESKTOP_PROOF_REMOTE_SERVER_URL: options.packagedServer.serverUrl,
      WANEX_DESKTOP_PROOF_REMOTE_PROFILE_ID:
        WANEX_DESKTOP_PROOF_REMOTE_PROFILE_ID,
      WANEX_DESKTOP_PROOF_REMOTE_PROFILE_NAME:
        WANEX_DESKTOP_PROOF_REMOTE_PROFILE_NAME,
      NODE_EXTRA_CA_CERTS: options.packagedServer.caPath,
    });
    await runRelaunchStep("relaunch-remote-media-restore", {
      WANEX_DESKTOP_PROOF_REMOTE_SERVER_URL: options.packagedServer.serverUrl,
      WANEX_DESKTOP_PROOF_REMOTE_PROFILE_ID:
        WANEX_DESKTOP_PROOF_REMOTE_PROFILE_ID,
      WANEX_DESKTOP_PROOF_REMOTE_PROFILE_NAME:
        WANEX_DESKTOP_PROOF_REMOTE_PROFILE_NAME,
      NODE_EXTRA_CA_CERTS: options.packagedServer.caPath,
    });
    await runRelaunchStep("relaunch-cancel-regenerate");
    await runRelaunchStep("relaunch-guided-follow-up");
    await runRelaunchStep("relaunch-side-query");
    await runRelaunchStep("relaunch-multimodal");
    await runRelaunchStep("relaunch-image-understanding");
    await runRelaunchStep("relaunch-image-generation");
    await runRelaunchStep("relaunch-plan");
    await runRelaunchStep("relaunch-goal");
    await runRelaunchStep("relaunch-schedule-create");
    await runRelaunchStep("relaunch-schedule-restore");
    await runRelaunchStep("relaunch-team");
    await runRelaunchStep("relaunch-plugin-install", {
      WANEX_DESKTOP_PROOF_EXTENSION_SELECTIONS: JSON.stringify([
        options.plugins.v1.root,
        options.plugins.v1.root,
        options.plugins.v2.root,
      ]),
    });
    await runRelaunchStep("relaunch-plugin-restore");
    }
    await runRelaunchStep("relaunch-cleanup");
    cleanupRequired = false;
    await runRelaunchStep("relaunch-unconfigured");
  } catch (error) {
    journeyFailure = error;
  }
  let cleanupFailure;
  if (cleanupRequired) {
    try {
      await runRelaunchStep(
        "relaunch-cleanup",
        {},
        {
          record: false,
          allowAlreadyClean: true,
        },
      );
    } catch (error) {
      cleanupFailure = error;
    }
  }
  if (journeyFailure !== undefined && cleanupFailure !== undefined) {
    throw new AggregateError(
      [journeyFailure, cleanupFailure],
      "Desktop relaunch journey and cleanup both failed",
    );
  }
  if (journeyFailure !== undefined) throw journeyFailure;
  if (cleanupFailure !== undefined) throw cleanupFailure;
  return {
    kind: "wanex.desktop.relaunch-journeys-receipt",
    ok: true,
    processCount: steps.length,
    credentialPassedProcessCount: 1,
    sameProfile: true,
    chatRelaunchReceivedCredential: false,
    ...(options.acceptance?.suite === "native" ? {} : {
    remoteAssistantRelaunchReceivedCredential: false,
    remoteAssistantRestoreRelaunchReceivedCredential: false,
    remoteMediaRelaunchReceivedCredential: false,
    remoteMediaRestoreRelaunchReceivedCredential: false,
    cancelRegenerateRelaunchReceivedCredential: false,
    guidedFollowUpRelaunchReceivedCredential: false,
    sideQueryRelaunchReceivedCredential: false,
    multimodalRelaunchReceivedCredential: false,
    imageGenerationRelaunchReceivedCredential: false,
    planRelaunchReceivedCredential: false,
    goalRelaunchReceivedCredential: false,
    scheduleCreateRelaunchReceivedCredential: false,
    scheduleRestoreRelaunchReceivedCredential: false,
    teamRelaunchReceivedCredential: false,
    pluginInstallRelaunchReceivedCredential: false,
    pluginRestoreRelaunchReceivedCredential: false,
    }),
    cleanupRelaunchReceivedCredential: false,
    finalRelaunchReceivedCredential: false,
    ...(options.acceptance?.suite === "native" ? {} : {
    schedule: {
      intervalSeconds: WANEX_DESKTOP_PROOF_SCHEDULE_INTERVAL_SECONDS,
      heldForMs: WANEX_DESKTOP_PROOF_SCHEDULE_HOLD_MS,
      crossedDeadlineCount: Math.floor(
        WANEX_DESKTOP_PROOF_SCHEDULE_HOLD_MS /
          (WANEX_DESKTOP_PROOF_SCHEDULE_INTERVAL_SECONDS * 1_000),
      ),
      createProviderRequestCount: 1,
      restoreProviderRequestCount: 1,
      nonOverlapVerified: true,
      disabledQuietWindowVerified: true,
      sameProfileRestored: true,
      removed: true,
    } }),
    steps,
  };

  async function runRelaunchStep(step, extraEnvironment = {}, behavior = {}) {
    const receiptPath = join(options.proofRoot, `${step}-receipt.json`);
    const requestOffset = options.provider.requests.length;
    const environment = {
      ...acceptanceEnvironment({}, { userDataPath: options.userDataDir, suite: options.acceptance?.suite, interactive: options.acceptance?.interactive }),
      WANEX_DESKTOP_PROOF_RECEIPT: receiptPath,
      WANEX_DESKTOP_PROOF_USER_DATA: options.userDataDir,
      WANEX_DESKTOP_PROOF_PROFILE_ID: profileId,
      WANEX_DESKTOP_PROOF_STEP: step,
      ...extraEnvironment,
    };
    if (
      step !== "relaunch-configure" &&
      Object.hasOwn(environment, "WANEX_DESKTOP_PROOF_PROVIDER_CREDENTIAL")
    ) {
      throw new Error(`Desktop ${step} must not receive a credential`);
    }
    let measured;
    let proofReleaseTriggered = false;
    const releasesHeldProviderResponse =
      step === "relaunch-guided-follow-up" ||
      step === "relaunch-side-query" ||
      step === "relaunch-schedule-create" ||
      step === "relaunch-remote-assistant";
    const onStdout = releasesHeldProviderResponse
      ? (stdout) => {
          const marker =
            step === "relaunch-guided-follow-up"
              ? WANEX_DESKTOP_PROOF_GUIDED_RELEASE_MARKER
              : step === "relaunch-side-query"
                ? WANEX_DESKTOP_PROOF_SIDE_QUERY_RELEASE_MARKER
                : step === "relaunch-schedule-create"
                  ? WANEX_DESKTOP_PROOF_SCHEDULE_RELEASE_MARKER
                  : WANEX_DESKTOP_PROOF_REMOTE_ASSISTANT_RELEASE_MARKER;
          if (proofReleaseTriggered || !stdout.includes(marker)) return;
          proofReleaseTriggered = true;
          const released =
            step === "relaunch-guided-follow-up"
              ? options.provider.releaseGuidedFollowUpParent()
              : step === "relaunch-side-query"
                ? options.provider.releaseSideQueryParent()
                : step === "relaunch-schedule-create"
                  ? options.provider.releaseSchedule()
                  : options.provider.releaseRemoteAssistant();
          if (!released) {
            throw new Error(`Desktop ${step} parent release was not accepted`);
          }
        }
      : undefined;
    try {
      measured = await measureDesktopSample(
        () =>
          run(
            step === "relaunch-chat" ? process.execPath : options.executable,
            step === "relaunch-chat" ? {
              ...environment,
              WANEX_DESKTOP_E2E_EXECUTABLE: options.executable,
              WANEX_DESKTOP_E2E_OUTPUT: join(options.proofRoot, "external-chat-results"),
            } : environment,
            step === "relaunch-chat"
              ? (process.platform === "win32" ? 390_000 : 180_000)
              : step.startsWith("relaunch-schedule-")
                ? 90_000
                : 60_000,
            receiptPath,
            step === "relaunch-chat" ? {
              args: [require.resolve("@playwright/test/cli"), "test", "--config",
                join(workspaceRoot, "apps/desktop/acceptance/desktop.config.mjs")],
            } : { onStdout },
          ),
        () => assertNoOwnedProcess(options.userDataDir),
      );
    } catch (error) {
      const providerEvidence = options.provider.requests.slice(requestOffset);
      throw new Error(
        `Desktop ${step} process failed with Provider evidence ${JSON.stringify(providerEvidence)}`,
        { cause: error },
      );
    }
    const runtime = JSON.parse(await readFile(receiptPath, "utf8"));
    assertDesktopIsolationEvidence(runtime.acceptance, options.acceptance ?? parseDesktopProofOptions([]));
    if (step === "relaunch-chat") {
      const native = options.acceptance?.suite === "native";
      if (runtime.renderer.clipboardCopyVerified !== true || runtime.renderer.clipboardReadDenied !== true ||
          runtime.renderer.nativeClipboardVerified !== native || runtime.renderer.clipboardMode !== (native ? "native" : "virtual") ||
          (native && runtime.renderer.nativeWindowVerified !== true)) throw new Error("Desktop clipboard/native evidence is missing or has the wrong mode");
    }
    assertRelaunchJourneyRuntimeReceipt(runtime, step, {
      allowAlreadyClean: behavior.allowAlreadyClean === true,
    });
    assertRelaunchJourneyFixtureRequests(
      options.provider.requests.slice(requestOffset),
      step,
    );
    if (
      step === "relaunch-remote-assistant" ||
      step === "relaunch-remote-assistant-restore" ||
      step === "relaunch-remote-media" ||
      step === "relaunch-remote-media-restore"
    ) {
      assertPackagedServerEvidence(options.packagedServer);
    }
    const evidence = {
      step,
      runtime,
      wallTimeMs: measured.wallTimeMs,
      receivedCredential: Object.hasOwn(
        environment,
        "WANEX_DESKTOP_PROOF_PROVIDER_CREDENTIAL",
      ),
    };
    if (JSON.stringify(evidence).includes(options.credential)) {
      throw new Error(`Desktop ${step} receipt leaked the credential`);
    }
    if (behavior.record !== false) steps.push(evidence);
    return evidence;
  }
}

export async function measureDesktopSample(
  runSample,
  auditOwnedProcesses,
  now = () => Date.now(),
) {
  const startedAt = now();
  let output;
  let runFailure;
  try {
    output = await runSample();
  } catch (error) {
    runFailure = error;
  }
  const wallTimeMs = now() - startedAt;
  let auditFailure;
  try {
    await auditOwnedProcesses();
  } catch (error) {
    auditFailure = error;
  }
  if (runFailure !== undefined && auditFailure !== undefined) {
    throw new AggregateError(
      [runFailure, auditFailure],
      "Desktop execution and process audit both failed",
    );
  }
  if (runFailure !== undefined) throw runFailure;
  if (auditFailure !== undefined) throw auditFailure;
  return { output, wallTimeMs };
}

function assertRuntimeReceipt(runtime) {
  if (
    runtime?.kind !== "wanex.desktop.runtime-receipt" ||
    runtime.ok !== true ||
    runtime.proofStep !== "lifecycle" ||
    runtime.renderer?.ok !== true ||
    runtime.renderer?.userVisible !== true ||
    runtime.renderer?.assistantVisible !== true ||
    runtime.renderer?.providerConfigured !== true ||
    runtime.renderer?.providerEditedWithoutCredential !== true ||
    runtime.renderer?.configuredProviderCount !== 2 ||
    runtime.renderer?.providerEvidenceRedacted !== true ||
    runtime.renderer?.activeProviderRemoved !== true ||
    runtime.renderer?.fallbackProviderReady !== true ||
    runtime.renderer?.fallbackModelId !==
      WANEX_DESKTOP_PROOF_INITIAL_MODEL_ID ||
    runtime.renderer?.fallbackModelResponseVisible !== true ||
    runtime.renderer?.providerLifecycleWithoutRestart !== true ||
    runtime.renderer?.providerReady !== true ||
    runtime.renderer?.modelSwitchAccepted !== true ||
    runtime.renderer?.draftPreservedAcrossModelSwitch !== true ||
    runtime.renderer?.selectedModelEndpointId?.length === 0 ||
    runtime.renderer?.selectedModelId !==
      WANEX_DESKTOP_PROOF_SELECTED_MODEL_ID ||
    runtime.renderer?.selectedModelResponseVisible !== true ||
    runtime.renderer?.selectedSessionTitle !== "Desktop assistant proof" ||
    runtime.renderer?.listedSessionTitle !== "Desktop assistant proof" ||
    runtime.renderer?.conversationIdentityIntegrity !== true ||
    runtime.renderer?.soleAssistantRenderer !== true ||
    runtime.renderer?.unknownRouteRejected !== true ||
    runtime.renderer?.canonicalTranscriptIntegrity !== true ||
    runtime.renderer?.commandPaletteContextual !== true ||
    runtime.renderer?.commandPaletteListsConversation !== true ||
    runtime.renderer?.commandPaletteListsShortcuts !== true ||
    runtime.renderer?.builtinDiagnosticCommandsHidden !== true ||
    runtime.renderer?.internalExecutionIdentitiesHidden !== true ||
    runtime.renderer?.sessionId?.length === 0 ||
    runtime.screenshots?.normal?.nonBlank !== true ||
    runtime.screenshots?.narrow?.nonBlank !== true ||
    !positiveScreenshotDimensions(runtime.screenshots.normal) ||
    !validScreenshotScale(runtime.screenshots.normal) ||
    !Number.isSafeInteger(runtime.screenshots?.normal?.bytes) ||
    runtime.screenshots.normal.bytes <= 0 ||
    !positiveScreenshotDimensions(runtime.screenshots.narrow) ||
    !validScreenshotScale(runtime.screenshots.narrow) ||
    !Number.isSafeInteger(runtime.screenshots?.narrow?.bytes) ||
    runtime.screenshots.narrow.bytes <= 0 ||
    runtime.privacy?.exposesStorePath !== false ||
    runtime.privacy?.exposesServiceBinaryPath !== false ||
    runtime.privacy?.exposesSecrets !== false ||
    runtime.privacy?.exposesRawStorageClient !== false ||
    runtime.privacy?.exposesElectronApi !== false ||
    !validRendererStartupTimings(runtime.rendererStartupMs)
  ) {
    throw new Error(`Desktop runtime proof failed: ${JSON.stringify(runtime)}`);
  }
}

function validRendererStartupTimings(value) {
  const keys = [
    "assistantSurfaceToInteractivePaint",
    "bootstrapToRootCommit",
    "initialSnapshot",
    "navigationToBootstrap",
    "rootCommitToSnapshotRequest",
    "snapshotResponseToAssistantSurface",
    "total",
  ];
  return (
    value !== null &&
    typeof value === "object" &&
    JSON.stringify(Object.keys(value).sort()) === JSON.stringify(keys) &&
    Object.values(value).every(
      (timing) =>
        typeof timing === "number" && Number.isFinite(timing) && timing >= 0,
    ) &&
    Math.abs(
      value.total -
        (value.navigationToBootstrap +
          value.bootstrapToRootCommit +
          value.rootCommitToSnapshotRequest +
          value.initialSnapshot +
          value.snapshotResponseToAssistantSurface +
          value.assistantSurfaceToInteractivePaint),
    ) < 0.1
  );
}

function positiveScreenshotDimensions(screenshot) {
  return (
    Number.isSafeInteger(screenshot?.contentWidth) &&
    screenshot.contentWidth > 0 &&
    Number.isSafeInteger(screenshot?.contentHeight) &&
    screenshot.contentHeight > 0
  );
}

function validScreenshotScale(screenshot) {
  if (
    !Number.isSafeInteger(screenshot?.pixelWidth) ||
    !Number.isSafeInteger(screenshot?.pixelHeight) ||
    !Number.isFinite(screenshot?.scaleFactor) ||
    screenshot.scaleFactor < 1 ||
    screenshot.scaleFactor > 4
  ) {
    return false;
  }
  const horizontal = screenshot.pixelWidth / screenshot.contentWidth;
  const vertical = screenshot.pixelHeight / screenshot.contentHeight;
  return (
    Math.abs(horizontal - vertical) < 0.01 &&
    Math.abs(horizontal - screenshot.scaleFactor) < 0.01
  );
}

function assertProviderFixtureRequests(requests) {
  const expectedModels = [
    WANEX_DESKTOP_PROOF_SELECTED_MODEL_ID,
    WANEX_DESKTOP_PROOF_INITIAL_MODEL_ID,
  ];
  if (
    requests.length !== expectedModels.length ||
    requests.some((request) => request.authorized !== true) ||
    requests.some((request) => !request.path.endsWith("/chat/completions")) ||
    requests.some((request, index) => request.model !== expectedModels[index])
  ) {
    throw new Error(
      `Desktop proof provider requests are invalid: ${JSON.stringify(requests)}`,
    );
  }
}

export function assertRelaunchJourneyFixtureRequests(requests, step) {
  if (step === "relaunch-remote-assistant") {
    const [request] = requests;
    if (
      requests.length !== 1 ||
      request?.authorized !== true ||
      request.model !== WANEX_DESKTOP_PROOF_REMOTE_ASSISTANT_MODEL_ID ||
      !request.path.endsWith("/chat/completions") ||
      request.remoteAssistantPhase !== "held" ||
      request.remoteAssistantReleaseReceived !== true ||
      request.remoteAssistantSettled !== true ||
      request.remoteAssistantClientClosed !== false
    ) {
      throw new Error(
        `Desktop Remote Assistant Provider requests are invalid: ${JSON.stringify(requests)}`,
      );
    }
    return;
  }
  if (step === "relaunch-remote-assistant-restore") {
    if (requests.length !== 0) {
      throw new Error(
        `Desktop Remote Assistant restore unexpectedly invoked Provider: ${JSON.stringify(requests)}`,
      );
    }
    return;
  }
  if (step === "relaunch-remote-media") {
    assertRemoteMediaFixtureRequests(requests);
    return;
  }
  if (step === "relaunch-remote-media-restore") {
    if (requests.length !== 0) {
      throw new Error(
        `Desktop Remote Media restore unexpectedly invoked Provider: ${JSON.stringify(requests)}`,
      );
    }
    return;
  }
  if (step === "relaunch-schedule-create") {
    assertScheduleCreateFixtureRequests(requests);
    return;
  }
  if (step === "relaunch-schedule-restore") {
    assertScheduleRestoreFixtureRequests(requests);
    return;
  }
  if (step === "relaunch-side-query") {
    assertSideQueryFixtureRequests(requests);
    return;
  }
  if (step === "relaunch-guided-follow-up") {
    assertGuidedFollowUpFixtureRequests(requests);
    return;
  }
  if (step === "relaunch-image-generation") {
    assertImageGenerationFixtureRequests(requests);
    return;
  }
  if (step === "relaunch-image-understanding") {
    assertImageUnderstandingFixtureRequests(requests);
    return;
  }
  if (step === "relaunch-plan") {
    assertPlanFixtureRequests(requests);
    return;
  }
  if (step === "relaunch-goal") {
    assertGoalFixtureRequests(requests);
    return;
  }
  if (step === "relaunch-team") {
    assertTeamFixtureRequests(requests);
    return;
  }
  if (step === "relaunch-cancel-regenerate") {
    assertCancelRegenerateFixtureRequests(requests);
    return;
  }
  const expectedModels =
    step === "relaunch-chat"
      ? Array(6).fill(WANEX_DESKTOP_PROOF_RELAUNCH_MODEL_ID)
      :
    step === "relaunch-configure" ||
    step === "relaunch-multimodal"
      ? [WANEX_DESKTOP_PROOF_RELAUNCH_MODEL_ID]
      : [];
  if (
    requests.length !== expectedModels.length ||
    (step === "relaunch-chat" && JSON.stringify(requests.map(request => request.workspacePhase ?? null)) !== JSON.stringify([null, "default-list", "default-final", "folders", "apply", "final"])) ||
    requests.some((request) => request.authorized !== true) ||
    requests.some((request) => !request.path.endsWith("/chat/completions")) ||
    requests.some(
      (request, index) => request.model !== expectedModels[index],
    ) ||
    requests.some((request) =>
      step === "relaunch-multimodal"
        ? request.imageInputCount !== 1 ||
          request.imageBytes <= 0 ||
          JSON.stringify(request.imageMediaTypes) !==
            JSON.stringify(["image/png"])
        : request.imageInputCount !== 0 ||
          request.imageBytes !== 0 ||
          request.imageMediaTypes.length !== 0,
    )
  ) {
    throw new Error(
      `Desktop ${step} Provider requests are invalid: ${JSON.stringify(requests)}`,
    );
  }
}

export function assertPackagedServerEvidence(server) {
  if (
    typeof server?.endpoint !== "string" ||
    !server.endpoint.endsWith("/v1/agent-host/message") ||
    typeof server.serverUrl !== "string" ||
    new URL(server.endpoint).origin !== new URL(server.serverUrl).origin ||
    new URL(server.serverUrl).pathname !== "/" ||
    typeof server.caPath !== "string" ||
    server.status?.state !== "open" ||
    server.status?.assistant !== "ready" ||
    server.status?.listener !== "ready" ||
    server.stderr !== ""
  ) {
    throw new Error(
      `Desktop packaged Server evidence is invalid: ${JSON.stringify({
        endpoint: server?.endpoint,
        serverUrl: server?.serverUrl,
        caPath: server?.caPath,
        status: server?.status,
        stderr: server?.stderr,
      })}`,
    );
  }
}

function assertScheduleCreateFixtureRequests(requests) {
  const [request] = requests;
  const retained = JSON.stringify(requests);
  if (
    requests.length !== 1 ||
    request?.authorized !== true ||
    !request.path.endsWith("/chat/completions") ||
    request.model !== WANEX_DESKTOP_PROOF_RELAUNCH_MODEL_ID ||
    request.imageInputCount !== 0 ||
    request.imageBytes !== 0 ||
    JSON.stringify(request.imageMediaTypes) !== JSON.stringify([]) ||
    request.schedulePhase !== "held" ||
    request.scheduleAttempt !== 1 ||
    request.scheduleReleaseReceived !== true ||
    request.scheduleSettled !== true ||
    request.scheduleClientClosed !== false ||
    retained.includes(WANEX_DESKTOP_PROOF_SCHEDULE_PROMPT) ||
    retained.includes(WANEX_DESKTOP_PROOF_SCHEDULE_PARTIAL_RESPONSE) ||
    retained.includes(WANEX_DESKTOP_PROOF_SCHEDULE_RESPONSE)
  ) {
    throw new Error(
      `Desktop Schedule create Provider requests are invalid: ${retained}`,
    );
  }
}

function assertScheduleRestoreFixtureRequests(requests) {
  const [request] = requests;
  const retained = JSON.stringify(requests);
  if (
    requests.length !== 1 ||
    request?.authorized !== true ||
    !request.path.endsWith("/chat/completions") ||
    request.model !== WANEX_DESKTOP_PROOF_RELAUNCH_MODEL_ID ||
    request.imageInputCount !== 0 ||
    request.imageBytes !== 0 ||
    JSON.stringify(request.imageMediaTypes) !== JSON.stringify([]) ||
    request.schedulePhase !== "restored" ||
    request.scheduleAttempt !== 2 ||
    retained.includes(WANEX_DESKTOP_PROOF_SCHEDULE_PROMPT) ||
    retained.includes(WANEX_DESKTOP_PROOF_SCHEDULE_RESTORED_RESPONSE)
  ) {
    throw new Error(
      `Desktop Schedule restore Provider requests are invalid: ${retained}`,
    );
  }
}

function assertTeamFixtureRequests(requests) {
  const [request] = requests;
  const retained = JSON.stringify(requests);
  if (
    requests.length !== 1 ||
    request?.authorized !== true ||
    !request.path.endsWith("/chat/completions") ||
    request.model !== WANEX_DESKTOP_PROOF_RELAUNCH_MODEL_ID ||
    request.teamPhase !== "round" ||
    request.teamInputImageCount !== 0 ||
    request.teamInputImageBytes !== 0 ||
    request.imageInputCount !== 0 ||
    request.imageBytes !== 0 ||
    JSON.stringify(request.imageMediaTypes) !== JSON.stringify([]) ||
    retained.includes(WANEX_DESKTOP_PROOF_TEAM_MESSAGE)
  ) {
    throw new Error(`Desktop Team Provider requests are invalid: ${retained}`);
  }
}

function assertSideQueryFixtureRequests(requests) {
  const [parent, query] = requests;
  const retained = JSON.stringify(requests);
  const valid = requests.every(
    (request) =>
      request.authorized === true &&
      request.path.endsWith("/chat/completions") &&
      request.model === WANEX_DESKTOP_PROOF_RELAUNCH_MODEL_ID &&
      request.imageInputCount === 0 &&
      request.imageBytes === 0 &&
      JSON.stringify(request.imageMediaTypes) === JSON.stringify([]),
  );
  if (
    requests.length !== 2 ||
    !valid ||
    parent?.sideQueryPhase !== "parent" ||
    parent.sideQueryReleaseReceived !== true ||
    parent.sideQueryParentSettled !== true ||
    parent.sideQueryParentClientClosed !== false ||
    query?.sideQueryPhase !== "query" ||
    query.sideQueryParentActiveAtRequest !== true ||
    query.sideQueryParentContextPresent !== true ||
    query.toolDefinitionCount !== 0 ||
    retained.includes(WANEX_DESKTOP_PROOF_SIDE_QUERY_PARENT_TEXT) ||
    retained.includes(WANEX_DESKTOP_PROOF_SIDE_QUERY_QUESTION) ||
    retained.includes(WANEX_DESKTOP_PROOF_SIDE_QUERY_ANSWER) ||
    retained.includes(WANEX_DESKTOP_PROOF_SIDE_QUERY_PARENT_PARTIAL_RESPONSE) ||
    retained.includes(WANEX_DESKTOP_PROOF_SIDE_QUERY_PARENT_RESPONSE)
  ) {
    throw new Error(
      `Desktop Side Query Provider requests are invalid: ${retained}`,
    );
  }
}

function assertGuidedFollowUpFixtureRequests(requests) {
  const [parent, child] = requests;
  const retained = JSON.stringify(requests);
  const valid = requests.every(
    (request) =>
      request.authorized === true &&
      request.path.endsWith("/chat/completions") &&
      request.model === WANEX_DESKTOP_PROOF_RELAUNCH_MODEL_ID &&
      request.imageInputCount === 0 &&
      request.imageBytes === 0 &&
      JSON.stringify(request.imageMediaTypes) === JSON.stringify([]),
  );
  if (
    requests.length !== 2 ||
    !valid ||
    parent?.guidedFollowUpPhase !== "parent" ||
    parent.guidedFollowUpReleaseReceived !== true ||
    parent.guidedFollowUpSettled !== true ||
    parent.guidedFollowUpClientClosed !== false ||
    child?.guidedFollowUpPhase !== "child" ||
    child.guidedFollowUpParentSettledBeforeRequest !== true ||
    retained.includes(WANEX_DESKTOP_PROOF_GUIDED_PARENT_TEXT) ||
    retained.includes(WANEX_DESKTOP_PROOF_GUIDED_FOLLOW_UP_TEXT) ||
    retained.includes(WANEX_DESKTOP_PROOF_GUIDED_PARENT_PARTIAL_RESPONSE) ||
    retained.includes(WANEX_DESKTOP_PROOF_GUIDED_PARENT_RESPONSE) ||
    retained.includes(WANEX_DESKTOP_PROOF_GUIDED_CHILD_RESPONSE)
  ) {
    throw new Error(
      `Desktop guided follow-up Provider requests are invalid: ${retained}`,
    );
  }
}

function assertCancelRegenerateFixtureRequests(requests) {
  const [held, regenerated] = requests;
  const retained = JSON.stringify(requests);
  const valid = requests.every(
    (request) =>
      request.authorized === true &&
      request.path.endsWith("/chat/completions") &&
      request.model === WANEX_DESKTOP_PROOF_RELAUNCH_MODEL_ID &&
      request.imageInputCount === 0 &&
      request.imageBytes === 0 &&
      JSON.stringify(request.imageMediaTypes) === JSON.stringify([]),
  );
  if (
    requests.length !== 2 ||
    !valid ||
    held?.cancelRegeneratePhase !== "held" ||
    held.cancelRegenerateAttempt !== 1 ||
    held.cancelRegenerateClientClosed !== true ||
    regenerated?.cancelRegeneratePhase !== "regenerated" ||
    regenerated.cancelRegenerateAttempt !== 2 ||
    retained.includes(WANEX_DESKTOP_PROOF_CANCEL_REGENERATE_TEXT) ||
    retained.includes(WANEX_DESKTOP_PROOF_CANCEL_PARTIAL_RESPONSE) ||
    retained.includes(WANEX_DESKTOP_PROOF_REGENERATED_RESPONSE)
  ) {
    throw new Error(
      `Desktop cancel/regenerate Provider requests are invalid: ${retained}`,
    );
  }
}

function assertImageUnderstandingFixtureRequests(requests) {
  const [reader1, described, reader2, editTool, editMedia, reader3, editFinal] = requests;
  const retained = JSON.stringify(requests);
  const validReader = (reader) =>
    reader?.authorized === true &&
    reader.path.endsWith("/vision/chat/completions") &&
    reader.model === WANEX_DESKTOP_PROOF_IMAGE_UNDERSTANDING_MODEL_ID &&
    reader.mediaRoutingPhase === "reader" &&
    reader.imageInputCount === 1 &&
    reader.imageBytes === 68;
  if (
    requests.length !== 7 ||
    !validReader(reader1) ||
    described?.authorized !== true ||
    !described.path.endsWith("/relaunch/chat/completions") ||
    described.model !== WANEX_DESKTOP_PROOF_RELAUNCH_MODEL_ID ||
    described.mediaRoutingPhase !== "primary_description" ||
    described.imageInputCount !== 0 ||
    described.imageBytes !== 0 ||
    !validReader(reader2) ||
    editTool?.authorized !== true ||
    !editTool.path.endsWith("/relaunch/chat/completions") ||
    editTool.model !== WANEX_DESKTOP_PROOF_RELAUNCH_MODEL_ID ||
    editTool.mediaRoutingPhase !== "image_reference_tool_call" ||
    editTool.imageInputCount !== 0 ||
    editTool.imageBytes !== 0 ||
    editMedia?.authorized !== true ||
    !editMedia.path.endsWith("/relaunch/images/edits") ||
    editMedia.mediaRoutingPhase !== "image_reference_media" ||
    editMedia.inputImageCount !== 1 ||
    editMedia.inputImageBytes <= 0 ||
    !validReader(reader3) ||
    editFinal?.authorized !== true ||
    !editFinal.path.endsWith("/relaunch/chat/completions") ||
    editFinal.model !== WANEX_DESKTOP_PROOF_RELAUNCH_MODEL_ID ||
    editFinal.mediaRoutingPhase !== "image_reference_final" ||
    editFinal.imageInputCount !== 0 ||
    editFinal.imageBytes !== 0 ||
    retained.includes(WANEX_DESKTOP_PROOF_IMAGE_UNDERSTANDING_DESCRIPTION) ||
    retained.includes(WANEX_DESKTOP_PROOF_IMAGE_EDIT_PROMPT)
  ) {
    throw new Error(
      `Desktop image understanding Provider requests are invalid: ${retained}`,
    );
  }
}

function assertImageGenerationFixtureRequests(requests) {
  const [toolCall, media, final] = requests;
  const retained = JSON.stringify(requests);
  if (
    requests.length !== 3 ||
    toolCall?.authorized !== true ||
    !toolCall.path.endsWith("/chat/completions") ||
    toolCall.model !== WANEX_DESKTOP_PROOF_RELAUNCH_MODEL_ID ||
    toolCall.imageGenerationPhase !== "tool_call" ||
    toolCall.imageInputCount !== 1 ||
    toolCall.imageBytes !== 68 ||
    JSON.stringify(toolCall.imageMediaTypes) !==
      JSON.stringify(["image/png"]) ||
    media?.authorized !== true ||
    !media.path.endsWith("/images/generations") ||
    media.model !== WANEX_DESKTOP_PROOF_IMAGE_GENERATION_MODEL_ID ||
    media.imageGenerationPhase !== "media" ||
    media.generatedImageCount !== 1 ||
    media.generatedImageBytes <= 0 ||
    JSON.stringify(media.generatedImageMediaTypes) !==
      JSON.stringify(["image/png"]) ||
    final?.authorized !== true ||
    !final.path.endsWith("/chat/completions") ||
    final.model !== WANEX_DESKTOP_PROOF_RELAUNCH_MODEL_ID ||
    final.imageGenerationPhase !== "final" ||
    final.imageInputCount !== 2 ||
    final.imageBytes !== 136 ||
    JSON.stringify(final.imageMediaTypes) !== JSON.stringify(["image/png"]) ||
    retained.includes(WANEX_DESKTOP_PROOF_IMAGE_GENERATION_TEXT) ||
    retained.includes(WANEX_DESKTOP_PROOF_IMAGE_GENERATION_PROMPT) ||
    retained.includes("b64_json") ||
    retained.includes("data:image/")
  ) {
    throw new Error(
      `Desktop image generation Provider requests are invalid: ${retained}`,
    );
  }
}

function assertRemoteMediaFixtureRequests(requests) {
  const [multimodal, toolCall, media, final] = requests;
  const retained = JSON.stringify(requests);
  if (
    requests.length !== 4 ||
    multimodal?.authorized !== true ||
    !multimodal.path.endsWith("/chat/completions") ||
    multimodal.model !== WANEX_DESKTOP_PROOF_REMOTE_ASSISTANT_MODEL_ID ||
    multimodal.imageGenerationPhase !== undefined ||
    multimodal.imageInputCount !== 1 ||
    multimodal.imageBytes <= 0 ||
    JSON.stringify(multimodal.imageMediaTypes) !==
      JSON.stringify(["image/png"]) ||
    toolCall?.authorized !== true ||
    !toolCall.path.endsWith("/chat/completions") ||
    toolCall.model !== WANEX_DESKTOP_PROOF_REMOTE_ASSISTANT_MODEL_ID ||
    toolCall.imageGenerationPhase !== "tool_call" ||
    toolCall.imageInputCount !== 1 ||
    toolCall.imageBytes <= 0 ||
    JSON.stringify(toolCall.imageMediaTypes) !==
      JSON.stringify(["image/png"]) ||
    media?.authorized !== true ||
    !media.path.endsWith("/images/generations") ||
    media.model !== WANEX_DESKTOP_PROOF_IMAGE_GENERATION_MODEL_ID ||
    media.imageGenerationPhase !== "media" ||
    media.generatedImageCount !== 1 ||
    media.generatedImageBytes <= 0 ||
    JSON.stringify(media.generatedImageMediaTypes) !==
      JSON.stringify(["image/png"]) ||
    final?.authorized !== true ||
    !final.path.endsWith("/chat/completions") ||
    final.model !== WANEX_DESKTOP_PROOF_REMOTE_ASSISTANT_MODEL_ID ||
    final.imageGenerationPhase !== "final" ||
    final.imageInputCount !== 2 ||
    final.imageBytes !== 136 ||
    JSON.stringify(final.imageMediaTypes) !== JSON.stringify(["image/png"]) ||
    retained.includes(WANEX_DESKTOP_PROOF_MULTIMODAL_TEXT) ||
    retained.includes(WANEX_DESKTOP_PROOF_REMOTE_MULTIMODAL_RESPONSE) ||
    retained.includes(WANEX_DESKTOP_PROOF_IMAGE_GENERATION_TEXT) ||
    retained.includes(WANEX_DESKTOP_PROOF_IMAGE_GENERATION_PROMPT) ||
    retained.includes("b64_json") ||
    retained.includes("data:image/") ||
    retained.includes("wrd_")
  ) {
    throw new Error(
      `Desktop Remote Media Provider requests are invalid: ${retained}`,
    );
  }
}

function assertPlanFixtureRequests(requests) {
  const [generation, clarification, ...executions] = requests;
  const execution = executions[0];
  const retained = JSON.stringify(requests);
  if (
    requests.length !== 5 ||
    generation?.authorized !== true ||
    !generation.path.endsWith("/chat/completions") ||
    generation.model !== WANEX_DESKTOP_PROOF_RELAUNCH_MODEL_ID ||
    generation.planPhase !== "generation" ||
    generation.planQuestionPhase !== "ask" ||
    clarification?.authorized !== true ||
    !clarification.path.endsWith("/chat/completions") ||
    clarification.model !== WANEX_DESKTOP_PROOF_RELAUNCH_MODEL_ID ||
    clarification.planPhase !== "generation" ||
    clarification.planQuestionPhase !== "answered" ||
    clarification.imageInputCount !== 1 || clarification.imageBytes !== 68 ||
    JSON.stringify(clarification.imageMediaTypes) !== JSON.stringify(["image/png"]) ||
    generation.imageInputCount !== 1 ||
    generation.imageBytes !== 68 ||
    JSON.stringify(generation.imageMediaTypes) !==
      JSON.stringify(["image/png"]) ||
    execution?.authorized !== true ||
    !execution.path.endsWith("/chat/completions") ||
    execution.model !== WANEX_DESKTOP_PROOF_RELAUNCH_MODEL_ID ||
    execution.planPhase !== "execution" ||
    JSON.stringify(executions.map(item => item.planExecutionPhase)) !== JSON.stringify(["write", "read", "verified"]) ||
    executions.some(item => !item.authorized || !item.path.endsWith("/chat/completions") || item.model !== WANEX_DESKTOP_PROOF_RELAUNCH_MODEL_ID || item.planPhase !== "execution" || item.imageInputCount !== 1 || item.imageBytes !== 68 || JSON.stringify(item.imageMediaTypes) !== JSON.stringify(["image/png"])) ||
    execution.imageInputCount !== 1 ||
    execution.imageBytes !== 68 ||
    JSON.stringify(execution.imageMediaTypes) !==
      JSON.stringify(["image/png"]) ||
    retained.includes(WANEX_DESKTOP_PROOF_PLAN_REQUEST) ||
    retained.includes(WANEX_DESKTOP_PROOF_PLAN_TITLE) ||
    retained.includes(WANEX_DESKTOP_PROOF_PLAN_SUMMARY) ||
    retained.includes(WANEX_DESKTOP_PROOF_PLAN_STEP_TITLE) ||
    retained.includes(WANEX_DESKTOP_PROOF_PLAN_RESPONSE)
  ) {
    throw new Error(`Desktop Plan Provider requests are invalid: ${retained}`);
  }
}

function assertGoalFixtureRequests(requests) {
  const [firstExecution, firstVerifier, secondExecution, secondVerifier] =
    requests;
  const retained = JSON.stringify(requests);
  const commonValid = requests.every(
    (request) =>
      request.authorized === true &&
      request.path.endsWith("/chat/completions") &&
      request.model === WANEX_DESKTOP_PROOF_RELAUNCH_MODEL_ID &&
      JSON.stringify(request.imageMediaTypes) ===
        JSON.stringify(
          request.goalPhase === "execution" ? ["image/png"] : [],
        ) &&
      request.imageBytes === (request.goalPhase === "execution" ? 68 : 0) &&
      request.imageInputCount === (request.goalPhase === "execution" ? 1 : 0),
  );
  if (
    requests.length !== 4 ||
    !commonValid ||
    firstExecution?.goalPhase !== "execution" ||
    firstExecution.goalAttempt !== 1 ||
    firstVerifier?.goalPhase !== "verifier" ||
    firstVerifier.goalAttempt !== 1 ||
    secondExecution?.goalPhase !== "execution" ||
    secondExecution.goalAttempt !== 2 ||
    secondVerifier?.goalPhase !== "verifier" ||
    secondVerifier.goalAttempt !== 2 ||
    retained.includes(WANEX_DESKTOP_PROOF_GOAL_OBJECTIVE) ||
    retained.includes(WANEX_DESKTOP_PROOF_GOAL_CRITERION) ||
    retained.includes(WANEX_DESKTOP_PROOF_GOAL_FIRST_RESPONSE) ||
    retained.includes(WANEX_DESKTOP_PROOF_GOAL_FINAL_RESPONSE) ||
    retained.includes(WANEX_DESKTOP_PROOF_GOAL_FIRST_VERIFICATION_REASON) ||
    retained.includes(WANEX_DESKTOP_PROOF_GOAL_FINAL_VERIFICATION_REASON)
  ) {
    throw new Error(`Desktop Goal Provider requests are invalid: ${retained}`);
  }
}

export function assertRelaunchJourneyRuntimeReceipt(
  runtime,
  step,
  options = {},
) {
  const renderer = runtime?.renderer;
  const commonInvalid =
    runtime?.kind !== "wanex.desktop.runtime-receipt" ||
    runtime.ok !== true ||
    runtime.proofStep !== step ||
    renderer?.ok !== true ||
    renderer?.step !== step ||
    renderer?.providerEvidenceRedacted !== true ||
    runtime.privacy?.exposesStorePath !== false ||
    runtime.privacy?.exposesServiceBinaryPath !== false ||
    runtime.privacy?.exposesSecrets !== false ||
    runtime.privacy?.exposesRawStorageClient !== false ||
    runtime.privacy?.exposesElectronApi !== false;
  if (commonInvalid) {
    throw new Error(
      `Desktop ${step} runtime proof failed: ${JSON.stringify(runtime)}`,
    );
  }
  let stepInvalid = false;
  if (step === "relaunch-configure") {
    stepInvalid =
      renderer.initialConfiguredProviderCount !== 0 ||
      renderer.configuredProviderCount !== 2 ||
      renderer.providerConfigured !== true ||
      renderer.providerReady !== true ||
      renderer.imageGenerationEndpointReady !== true ||
      renderer.modelId !== WANEX_DESKTOP_PROOF_RELAUNCH_MODEL_ID ||
      typeof renderer.sessionId !== "string" ||
      renderer.sessionId.length === 0 ||
      renderer.initialTranscriptVisible !== true ||
      renderer.initialResponseVisible !== true ||
      renderer.conversationSubmitted !== true;
  } else if (step === "relaunch-chat") {
    stepInvalid =
      runtime.driver !== "playwright-cdp" ||
      runtime.security?.packaged !== true ||
      runtime.security?.sandbox !== true ||
      runtime.security?.contextIsolation !== true ||
      runtime.security?.nodeIntegration !== false ||
      runtime.security?.webSecurity !== true ||
      renderer.appearanceRestored !== true ||
      renderer.initialConfiguredProviderCount !== 2 ||
      renderer.configuredProviderCount !== 2 ||
      renderer.providerConfigured !== true ||
      renderer.providerReady !== true ||
      renderer.modelId !== WANEX_DESKTOP_PROOF_RELAUNCH_MODEL_ID ||
      typeof renderer.sessionId !== "string" ||
      renderer.sessionId.length === 0 ||
      renderer.initialTranscriptVisible !== true ||
      renderer.initialResponseVisible !== true ||
      renderer.conversationSubmitted !== true ||
      renderer.userVisible !== true ||
      renderer.assistantVisible !== true ||
      renderer.responseVisible !== true ||
      renderer.followUpSessionPreserved !== true ||
      renderer.followUpResponseVisible !== true ||
      renderer.directImageRestored !== true ||
      renderer.directImagePreviewVisible !== true ||
      renderer.defaultWorkspaceVerified !== true ||
      renderer.workspaceFoldersGranted !== true ||
      renderer.workspaceFilesApplied !== true ||
      renderer.workspaceDiffReviewed !== true ||
      renderer.workspaceUndoReapplyVerified !== true ||
      renderer.workspaceConflictProtected !== true ||
      renderer.workspaceHistoryRestored !== true;
  } else if (
    step === "relaunch-remote-media" ||
    step === "relaunch-remote-media-restore"
  ) {
    const commonKeys = [
      "capabilityRetired",
      "ok",
      "profileRestored",
      "providerEvidenceRedacted",
      "remoteEvidenceHidden",
      "remoteLocationSelected",
      "remoteModelReady",
      "sessionId",
      "step",
      "timingsMs",
    ];
    const uploadKeys = [
      "attachmentCapabilityUrlLocal",
      "attachmentPickerVisible",
      "attachmentPreviewVisible",
      "generatedPreviewVisible",
      "generatedResourceEvidenceValid",
      "generatedResourceVisible",
      "imageGenerationToolSucceeded",
      "multimodalConversationSubmitted",
      "multimodalResponseVisible",
      "staleUploadAbsent",
      "staleUploadRejected",
      "unsupportedAttachmentRejected",
      "unsupportedDraftPreserved",
      "uploadedResourceVisible",
    ];
    const restoreKeys = [
      "attachmentDraftEmpty",
      "generatedPreviewRestored",
      "generatedResourceRestored",
      "generatedTranscriptRestored",
      "uploadedPreviewRestored",
      "uploadedResourceRestored",
      "uploadedTranscriptRestored",
    ];
    const commonInvalid =
      !exactRendererShape(renderer, [
        ...commonKeys,
        ...(step === "relaunch-remote-media" ? uploadKeys : restoreKeys),
      ]) ||
      renderer.providerEvidenceRedacted !== true ||
      renderer.profileRestored !== true ||
      renderer.remoteLocationSelected !== true ||
      renderer.remoteModelReady !== true ||
      typeof renderer.sessionId !== "string" ||
      renderer.sessionId.length === 0 ||
      renderer.remoteEvidenceHidden !== true ||
      renderer.capabilityRetired !== true;
    stepInvalid =
      commonInvalid ||
      (step === "relaunch-remote-media"
        ? renderer.attachmentPickerVisible !== true ||
          renderer.unsupportedAttachmentRejected !== true ||
          renderer.unsupportedDraftPreserved !== true ||
          renderer.attachmentPreviewVisible !== true ||
          renderer.attachmentCapabilityUrlLocal !== true ||
          renderer.multimodalConversationSubmitted !== true ||
          renderer.multimodalResponseVisible !== true ||
          renderer.uploadedResourceVisible !== true ||
          renderer.imageGenerationToolSucceeded !== true ||
          renderer.generatedResourceVisible !== true ||
          renderer.generatedResourceEvidenceValid !== true ||
          renderer.generatedPreviewVisible !== true ||
          renderer.staleUploadRejected !== true ||
          renderer.staleUploadAbsent !== true
        : renderer.uploadedTranscriptRestored !== true ||
          renderer.uploadedResourceRestored !== true ||
          renderer.uploadedPreviewRestored !== true ||
          renderer.generatedTranscriptRestored !== true ||
          renderer.generatedResourceRestored !== true ||
          renderer.generatedPreviewRestored !== true ||
          renderer.attachmentDraftEmpty !== true);
  } else if (
    step === "relaunch-remote-assistant" ||
    step === "relaunch-remote-assistant-restore"
  ) {
    const expectedKeys = [
      "attachmentUploadAvailable",
      "authenticationFailurePreservedLocal",
      "authenticationFailureVisible",
      "credentialAbsentFromRenderer",
      "credentialCorrectedThroughVisibleForm",
      "credentialResolvedAfterRelaunch",
      "hostLocalAdministrationUnavailable",
      "internalIdentityEvidenceHidden",
      "localTranscriptRestored",
      "ok",
      "profilePersisted",
      "profileRestoredAfterRelaunch",
      "profileSavedThroughVisibleForm",
      "providerEvidenceRedacted",
      "remoteFinalResponseVisible",
      "remoteLocationSelected",
      "remoteMessageSubmitted",
      "remoteModelReady",
      "remotePartialVisible",
      "remotePromptAbsentLocally",
      "remoteTranscriptReconciled",
      "remoteTransientAbsent",
      "serverUrlAbsentFromRenderer",
      "sessionIdentityIsolated",
      "step",
      "switchedToLocalWhileRemoteRunning",
      "timingsMs",
    ];
    const commonAssistantInvalid =
      !exactRendererShape(renderer, expectedKeys) ||
      renderer.providerEvidenceRedacted !== true ||
      renderer.profilePersisted !== true ||
      renderer.credentialAbsentFromRenderer !== true ||
      renderer.serverUrlAbsentFromRenderer !== true ||
      renderer.remoteLocationSelected !== true ||
      renderer.remoteModelReady !== true ||
      renderer.localTranscriptRestored !== true ||
      renderer.remotePromptAbsentLocally !== true ||
      renderer.sessionIdentityIsolated !== true ||
      renderer.remoteTranscriptReconciled !== true ||
      renderer.remoteFinalResponseVisible !== true ||
      renderer.remoteTransientAbsent !== true ||
      renderer.attachmentUploadAvailable !== true ||
      renderer.hostLocalAdministrationUnavailable !== true ||
      renderer.internalIdentityEvidenceHidden !== true;
    stepInvalid =
      commonAssistantInvalid ||
      (step === "relaunch-remote-assistant"
        ? renderer.profileSavedThroughVisibleForm !== true ||
          renderer.authenticationFailureVisible !== true ||
          renderer.authenticationFailurePreservedLocal !== true ||
          renderer.credentialCorrectedThroughVisibleForm !== true ||
          renderer.remoteMessageSubmitted !== true ||
          renderer.remotePartialVisible !== true ||
          renderer.switchedToLocalWhileRemoteRunning !== true ||
          renderer.profileRestoredAfterRelaunch !== false ||
          renderer.credentialResolvedAfterRelaunch !== false
        : renderer.profileSavedThroughVisibleForm !== false ||
          renderer.authenticationFailureVisible !== false ||
          renderer.authenticationFailurePreservedLocal !== false ||
          renderer.credentialCorrectedThroughVisibleForm !== false ||
          renderer.remoteMessageSubmitted !== false ||
          renderer.remotePartialVisible !== false ||
          renderer.switchedToLocalWhileRemoteRunning !== false ||
          renderer.profileRestoredAfterRelaunch !== true ||
          renderer.credentialResolvedAfterRelaunch !== true);
  } else if (step === "relaunch-cancel-regenerate") {
    stepInvalid =
      renderer.initialConfiguredProviderCount !== 2 ||
      renderer.configuredProviderCount !== 2 ||
      renderer.providerConfigured !== true ||
      renderer.providerReady !== true ||
      renderer.providerEvidenceRedacted !== true ||
      renderer.modelId !== WANEX_DESKTOP_PROOF_RELAUNCH_MODEL_ID ||
      typeof renderer.sessionId !== "string" ||
      renderer.sessionId.length === 0 ||
      renderer.conversationSubmitted !== true ||
      renderer.userVisible !== true ||
      renderer.assistantVisible !== true ||
      renderer.responseVisible !== true ||
      renderer.cancellationSubmitted !== true ||
      renderer.cancellationSucceeded !== true ||
      renderer.cancellationSessionPreserved !== true ||
      renderer.cancelledUserVisible !== true ||
      renderer.cancelledAssistantAbsent !== true ||
      renderer.regenerationSubmitted !== true ||
      renderer.regenerationFreshOperation !== true ||
      renderer.regenerationSucceeded !== true ||
      renderer.regenerationSessionPreserved !== true ||
      renderer.regenerationResponseVisible !== true;
  } else if (step === "relaunch-guided-follow-up") {
    stepInvalid =
      renderer.initialConfiguredProviderCount !== 2 ||
      renderer.configuredProviderCount !== 2 ||
      renderer.providerConfigured !== true ||
      renderer.providerReady !== true ||
      renderer.providerEvidenceRedacted !== true ||
      renderer.modelId !== WANEX_DESKTOP_PROOF_RELAUNCH_MODEL_ID ||
      typeof renderer.sessionId !== "string" ||
      renderer.sessionId.length === 0 ||
      renderer.conversationSubmitted !== true ||
      renderer.userVisible !== true ||
      renderer.assistantVisible !== true ||
      renderer.responseVisible !== true ||
      renderer.guidedParentSubmitted !== true ||
      renderer.guidedParentPartialVisible !== true ||
      renderer.guidedDefaultQueueVisible !== true ||
      renderer.guidedFollowUpSubmitted !== true ||
      renderer.guidedDraftClearedAfterAcceptance !== true ||
      renderer.guidedPendingVisible !== true ||
      renderer.guidedParentOperationPreserved !== true ||
      renderer.guidedParentResponseVisible !== true ||
      renderer.guidedChildFreshOperation !== true ||
      renderer.guidedChildPromoted !== true ||
      renderer.guidedChildResponseVisible !== true ||
      renderer.guidedFollowUpSessionPreserved !== true ||
      renderer.guidedParentCompletedWithoutCancellation !== true;
  } else if (step === "relaunch-side-query") {
    stepInvalid =
      renderer.initialConfiguredProviderCount !== 2 ||
      renderer.configuredProviderCount !== 2 ||
      renderer.providerConfigured !== true ||
      renderer.providerReady !== true ||
      renderer.providerEvidenceRedacted !== true ||
      renderer.modelId !== WANEX_DESKTOP_PROOF_RELAUNCH_MODEL_ID ||
      typeof renderer.sessionId !== "string" ||
      renderer.sessionId.length === 0 ||
      renderer.conversationSubmitted !== true ||
      renderer.userVisible !== true ||
      renderer.assistantVisible !== true ||
      renderer.responseVisible !== true ||
      renderer.sideQueryParentSubmitted !== true ||
      renderer.sideQueryParentPartialVisible !== true ||
      renderer.sideQueryDisclosureVisible !== true ||
      renderer.sideQuerySubmitted !== true ||
      renderer.sideQueryAnswerVisible !== true ||
      renderer.sideQueryParentOperationPreserved !== true ||
      renderer.sideQueryTranscriptUnchanged !== true ||
      renderer.sideQueryDismissed !== true ||
      renderer.sideQueryParentResponseVisible !== true ||
      renderer.sideQuerySessionPreserved !== true ||
      renderer.sideQueryParentCompletedWithoutCancellation !== true;
  } else if (step === "relaunch-multimodal") {
    stepInvalid =
      renderer.initialConfiguredProviderCount !== 2 ||
      renderer.configuredProviderCount !== 2 ||
      renderer.providerConfigured !== true ||
      renderer.providerReady !== true ||
      renderer.modelId !== WANEX_DESKTOP_PROOF_RELAUNCH_MODEL_ID ||
      typeof renderer.sessionId !== "string" ||
      renderer.sessionId.length === 0 ||
      renderer.attachmentPickerVisible !== true ||
      renderer.unsupportedAttachmentRejected !== true ||
      renderer.unsupportedDraftPreserved !== true ||
      renderer.attachmentPreviewVisible !== true ||
      renderer.attachmentRemoved !== true ||
      renderer.attachmentReadded !== true ||
      renderer.attachmentPasted !== true ||
      renderer.attachmentDropped !== true ||
      renderer.multimodalConversationSubmitted !== true ||
      renderer.multimodalResourceVisible !== true ||
      renderer.multimodalCanonicalPreviewVisible !== true ||
      renderer.conversationSubmitted !== true ||
      renderer.userVisible !== true ||
      renderer.assistantVisible !== true ||
      renderer.responseVisible !== true;
  } else if (step === "relaunch-image-understanding") {
    stepInvalid =
      renderer.initialConfiguredProviderCount !== 2 ||
      renderer.configuredProviderCount !== 2 ||
      renderer.providerConfigured !== true ||
      renderer.providerReady !== true ||
      renderer.providerEvidenceRedacted !== true ||
      renderer.modelId !== WANEX_DESKTOP_PROOF_RELAUNCH_MODEL_ID ||
      typeof renderer.sessionId !== "string" ||
      renderer.sessionId.length === 0 ||
      renderer.imageUnderstandingRouteSelected !== true ||
      renderer.imageUnderstandingDescriptionUsed !== true ||
      renderer.imageUnderstandingPrimaryNoImage !== true ||
      renderer.imageUnderstandingConversationSubmitted !== true ||
      renderer.imageEditConversationSubmitted !== true ||
      renderer.imageEditToolSucceeded !== true ||
      renderer.imageEditResourceEvidenceValid !== true ||
      renderer.imageEditResourcePreviewVisible !== true ||
      renderer.conversationSubmitted !== true ||
      renderer.userVisible !== true ||
      renderer.assistantVisible !== true ||
      renderer.responseVisible !== true;
  } else if (step === "relaunch-image-generation") {
    stepInvalid =
      renderer.initialConfiguredProviderCount !== 2 ||
      renderer.configuredProviderCount !== 2 ||
      renderer.providerConfigured !== true ||
      renderer.providerReady !== true ||
      renderer.providerEvidenceRedacted !== true ||
      renderer.modelId !== WANEX_DESKTOP_PROOF_RELAUNCH_MODEL_ID ||
      typeof renderer.sessionId !== "string" ||
      renderer.sessionId.length === 0 ||
      renderer.conversationSubmitted !== true ||
      renderer.userVisible !== true ||
      renderer.assistantVisible !== true ||
      renderer.responseVisible !== true ||
      renderer.imageGenerationEndpointReady !== true ||
      renderer.imageGenerationConversationSubmitted !== true ||
      renderer.imageGenerationSessionPreserved !== true ||
      renderer.imageGenerationToolSucceeded !== true ||
      renderer.generatedResourceEvidenceValid !== true ||
      renderer.generatedResourcePreviewVisible !== true;
  } else if (step === "relaunch-plan") {
    stepInvalid =
      renderer.initialConfiguredProviderCount !== 2 ||
      renderer.configuredProviderCount !== 2 ||
      renderer.providerConfigured !== true ||
      renderer.providerReady !== true ||
      renderer.providerEvidenceRedacted !== true ||
      renderer.modelId !== WANEX_DESKTOP_PROOF_RELAUNCH_MODEL_ID ||
      typeof renderer.sessionId !== "string" ||
      renderer.sessionId.length === 0 ||
      renderer.conversationSubmitted !== true ||
      renderer.userVisible !== true ||
      renderer.assistantVisible !== true ||
      renderer.responseVisible !== true ||
      renderer.planGenerated !== true ||
      renderer.planReadyBeforeApproval !== true ||
      renderer.planExecutionAbsentBeforeApproval !== true ||
      renderer.planApproved !== true ||
      renderer.planExecuted !== true ||
      renderer.planSessionPreserved !== true ||
      renderer.planResponseVisible !== true ||
      renderer.planProposalRevision !== 2;
  } else if (step === "relaunch-goal") {
    stepInvalid =
      renderer.initialConfiguredProviderCount !== 2 ||
      renderer.configuredProviderCount !== 2 ||
      renderer.providerConfigured !== true ||
      renderer.providerReady !== true ||
      renderer.providerEvidenceRedacted !== true ||
      renderer.modelId !== WANEX_DESKTOP_PROOF_RELAUNCH_MODEL_ID ||
      typeof renderer.sessionId !== "string" ||
      renderer.sessionId.length === 0 ||
      renderer.conversationSubmitted !== true ||
      renderer.userVisible !== true ||
      renderer.assistantVisible !== true ||
      renderer.responseVisible !== true ||
      renderer.goalStarted !== true ||
      renderer.goalAutonomousContinuation !== true ||
      renderer.goalSucceeded !== true ||
      renderer.goalSessionPreserved !== true ||
      renderer.goalFinalResponseVisible !== true ||
      renderer.goalAttemptCount !== 2 ||
      JSON.stringify(renderer.goalVerificationResults) !==
        JSON.stringify(["failed", "passed"]);
  } else if (step === "relaunch-team") {
    const expectedKeys = [
      "activeRoundObserved",
      "automaticTerminalRefresh",
      "contextAutoOpened",
      "contextVisible",
      "coordinatedModeDefault",
      "coordinatorAssigned",
      "coordinatorMemberGuards",
      "deliveryReplied",
      "existingAgentSessionAvailable",
      "groupCreated",
      "groupSelected",
      "groupTitleVisible",
      "hostPathEvidenceHidden",
      "initialCoordinatorAssigned",
      "initialMembersReady",
      "internalIdentityEvidenceHidden",
      "ok",
      "originalSessionRestored",
      "participantAdded",
      "participantCount",
      "participantNameVisible",
      "providerEvidenceRedacted",
      "providerReady",
      "publicAgentReplyVisible",
      "roundCompleted",
      "roundSubmitted",
      "sessionOnlyComposerAbsent",
      "sessionOnlyControlsAbsent",
      "singleCoordinatorDelivery",
      "singlePublicCoordinatorReply",
      "step",
      "teamComposerVisible",
      "teamTimelineVisible",
      "timingsMs"
];
    const timingKeys = [
      "conversationSettlement",
      "journeyPreparation",
      "rendererPostSettlement",
    ];
    stepInvalid =
      JSON.stringify(Object.keys(renderer).sort()) !==
        JSON.stringify(expectedKeys) ||
      JSON.stringify(Object.keys(renderer.timingsMs ?? {}).sort()) !==
        JSON.stringify(timingKeys) ||
      Object.values(renderer.timingsMs ?? {}).some(
        (value) => !Number.isFinite(value) || value < 0,
      ) ||
      renderer.providerReady !== true ||
      renderer.existingAgentSessionAvailable !== true ||
      renderer.groupCreated !== true ||
      renderer.groupSelected !== true ||
      renderer.groupTitleVisible !== true ||
      renderer.coordinatedModeDefault !== true ||
      renderer.initialMembersReady !== true ||
      renderer.initialCoordinatorAssigned !== true ||
      renderer.coordinatorAssigned !== true ||
      renderer.coordinatorMemberGuards !== true ||
      renderer.contextAutoOpened !== true ||
      renderer.teamTimelineVisible !== true ||
      renderer.teamComposerVisible !== true ||
      renderer.contextVisible !== true ||
      renderer.participantAdded !== true ||
      renderer.participantCount !== 1 ||
      renderer.participantNameVisible !== true ||
      renderer.providerEvidenceRedacted !== true ||
      renderer.roundSubmitted !== true ||
      renderer.activeRoundObserved !== true ||
      renderer.automaticTerminalRefresh !== true ||
      renderer.roundCompleted !== true ||
      renderer.deliveryReplied !== true ||
      renderer.singleCoordinatorDelivery !== true ||
      renderer.publicAgentReplyVisible !== true ||
      renderer.singlePublicCoordinatorReply !== true ||
      renderer.sessionOnlyComposerAbsent !== true ||
      renderer.sessionOnlyControlsAbsent !== true ||
      renderer.internalIdentityEvidenceHidden !== true ||
      renderer.hostPathEvidenceHidden !== true ||
      renderer.originalSessionRestored !== true;
  } else if (step === "relaunch-schedule-create") {
    const expectedKeys = [
      "activeModelSelected",
      "disabledBeforeRelease",
      "disabledQuietWindowObserved",
      "enabledAtCreation",
      "firstFinalResponseVisible",
      "firstPartialResponseVisible",
      "firstUserVisible",
      "internalIdentityEvidenceHidden",
      "intervalSeconds",
      "isolatedSessionSelected",
      "ok",
      "providerEvidenceRedacted",
      "providerReady",
      "scheduleCreated",
      "scheduleSessionVisible",
      "skipMisfireSelected",
      "step",
      "timingsMs",
      "visibleFormCreated",
    ];
    stepInvalid =
      !exactRendererShape(renderer, expectedKeys) ||
      renderer.providerReady !== true ||
      renderer.intervalSeconds !==
        WANEX_DESKTOP_PROOF_SCHEDULE_INTERVAL_SECONDS ||
      renderer.visibleFormCreated !== true ||
      renderer.isolatedSessionSelected !== true ||
      renderer.activeModelSelected !== true ||
      renderer.skipMisfireSelected !== true ||
      renderer.enabledAtCreation !== true ||
      renderer.scheduleCreated !== true ||
      renderer.scheduleSessionVisible !== true ||
      renderer.firstUserVisible !== true ||
      renderer.firstPartialResponseVisible !== true ||
      renderer.firstFinalResponseVisible !== true ||
      renderer.disabledBeforeRelease !== true ||
      renderer.disabledQuietWindowObserved !== true ||
      renderer.internalIdentityEvidenceHidden !== true;
  } else if (step === "relaunch-schedule-restore") {
    const expectedKeys = [
      "canonicalRemovedStateVisible",
      "disabledAfterExecution",
      "disabledQuietWindowObserved",
      "internalIdentityEvidenceHidden",
      "intervalSeconds",
      "ok",
      "persistedTranscriptVisible",
      "providerEvidenceRedacted",
      "providerReady",
      "reenabled",
      "removed",
      "restoredDefinitionVisible",
      "restoredDisabledState",
      "restoredExecutionResponseVisible",
      "restoredExecutionUserVisible",
      "step",
      "timingsMs",
    ];
    stepInvalid =
      !exactRendererShape(renderer, expectedKeys) ||
      renderer.providerReady !== true ||
      renderer.intervalSeconds !==
        WANEX_DESKTOP_PROOF_SCHEDULE_INTERVAL_SECONDS ||
      renderer.restoredDefinitionVisible !== true ||
      renderer.restoredDisabledState !== true ||
      renderer.persistedTranscriptVisible !== true ||
      renderer.reenabled !== true ||
      renderer.restoredExecutionUserVisible !== true ||
      renderer.restoredExecutionResponseVisible !== true ||
      renderer.disabledAfterExecution !== true ||
      renderer.disabledQuietWindowObserved !== true ||
      renderer.removed !== true ||
      renderer.canonicalRemovedStateVisible !== true ||
      renderer.internalIdentityEvidenceHidden !== true;
  } else if (step === "relaunch-plugin-install") {
    const expectedKeys = [
      "attentionDiagnosticVisible",
      "attentionVisible",
      "cancelReviewEvidenceVisible",
      "cancelledReviewNotInstalled",
      "commandAbsentWhileDisabled",
      "commandId",
      "commandReturnedAfterEnable",
      "initialEmptyStateVisible",
      "internalIdentityEvidenceHidden",
      "ok",
      "pathEvidenceHidden",
      "pluginId",
      "providerEvidenceRedacted",
      "retryAvailable",
      "retryRecovered",
      "reviewCancelled",
      "singleActiveVersion",
      "step",
      "timingsMs",
      "v1CommandAvailable",
      "v1CommandExecuted",
      "v1Disabled",
      "v1DisabledAfterReplacement",
      "v1Enabled",
      "v1Installed",
      "v1Version",
      "v2CommandExecuted",
      "v2Installed",
      "v2ReviewEvidenceVisible",
      "v2Version",
    ];
    stepInvalid =
      !exactRendererShape(renderer, expectedKeys) ||
      !validPluginIdentity(renderer) ||
      renderer.initialEmptyStateVisible !== true ||
      renderer.cancelReviewEvidenceVisible !== true ||
      renderer.reviewCancelled !== true ||
      renderer.cancelledReviewNotInstalled !== true ||
      renderer.v1Installed !== true ||
      renderer.v1CommandAvailable !== true ||
      renderer.v1CommandExecuted !== true ||
      renderer.v1Disabled !== true ||
      renderer.commandAbsentWhileDisabled !== true ||
      renderer.v1Enabled !== true ||
      renderer.commandReturnedAfterEnable !== true ||
      renderer.v2ReviewEvidenceVisible !== true ||
      renderer.attentionVisible !== true ||
      renderer.attentionDiagnosticVisible !== true ||
      renderer.retryAvailable !== true ||
      renderer.retryRecovered !== true ||
      renderer.v2Installed !== true ||
      renderer.v1DisabledAfterReplacement !== true ||
      renderer.singleActiveVersion !== true ||
      renderer.v2CommandExecuted !== true ||
      renderer.pathEvidenceHidden !== true ||
      renderer.internalIdentityEvidenceHidden !== true;
  } else if (step === "relaunch-plugin-restore") {
    const expectedKeys = [
      "busyTransientAbsent",
      "canonicalRemovedStateVisible",
      "commandAbsentAfterRemoval",
      "commandId",
      "commandRestored",
      "internalIdentityEvidenceHidden",
      "ok",
      "pathEvidenceHidden",
      "pluginId",
      "providerEvidenceRedacted",
      "restoredCommandExecuted",
      "reviewTransientAbsent",
      "singleActiveVersionRestored",
      "step",
      "timingsMs",
      "v1DisabledRestored",
      "v1Removed",
      "v1Version",
      "v2InstalledRestored",
      "v2Removed",
      "v2Version",
    ];
    stepInvalid =
      !exactRendererShape(renderer, expectedKeys) ||
      !validPluginIdentity(renderer) ||
      renderer.reviewTransientAbsent !== true ||
      renderer.busyTransientAbsent !== true ||
      renderer.v1DisabledRestored !== true ||
      renderer.v2InstalledRestored !== true ||
      renderer.singleActiveVersionRestored !== true ||
      renderer.commandRestored !== true ||
      renderer.restoredCommandExecuted !== true ||
      renderer.v2Removed !== true ||
      renderer.v1Removed !== true ||
      renderer.canonicalRemovedStateVisible !== true ||
      renderer.commandAbsentAfterRemoval !== true ||
      renderer.pathEvidenceHidden !== true ||
      renderer.internalIdentityEvidenceHidden !== true;
  } else if (step === "relaunch-cleanup") {
    stepInvalid =
      (options.allowAlreadyClean === true
        ? ![0, 2].includes(renderer.initialConfiguredProviderCount)
        : renderer.initialConfiguredProviderCount !== 2) ||
      renderer.configuredProviderCount !== 0 ||
      renderer.cleanupCompleted !== true ||
      renderer.credentialCleanupPending !== false ||
      renderer.chatBlocked !== true;
  } else if (step === "relaunch-unconfigured") {
    stepInvalid =
      renderer.initialConfiguredProviderCount !== 0 ||
      renderer.configuredProviderCount !== 0 ||
      renderer.chatBlocked !== true;
  } else {
    stepInvalid = true;
  }
  if (stepInvalid) {
    throw new Error(
      `Desktop ${step} runtime proof failed: ${JSON.stringify(runtime)}`,
    );
  }
}

function exactRendererShape(renderer, expectedKeys) {
  const timingKeys = [
    "conversationSettlement",
    "journeyPreparation",
    "rendererPostSettlement",
  ];
  return (
    JSON.stringify(Object.keys(renderer).sort()) ===
      JSON.stringify([...expectedKeys].sort()) &&
    JSON.stringify(Object.keys(renderer.timingsMs ?? {}).sort()) ===
      JSON.stringify(timingKeys) &&
    Object.values(renderer.timingsMs ?? {}).every(
      (value) => Number.isFinite(value) && value >= 0,
    )
  );
}

function validPluginIdentity(renderer) {
  return (
    renderer.pluginId === "wanex.proof.extension" &&
    renderer.commandId === "wanex.proof.extension.echo" &&
    renderer.v1Version === "1.0.0" &&
    renderer.v2Version === "2.0.0"
  );
}

async function hashImmutableResources(packageDir) {
  const resourcesDir = desktopResourcesDir(packageDir);
  const nativeDir = join(resourcesDir, "native");
  const credentialDir = join(resourcesDir, "credentials");
  const nativeManifest = JSON.parse(
    await readFile(join(nativeDir, "runtime-artifacts.json"), "utf8"),
  );
  const target = nativeManifest.targets.find(
    (item) => item.platform === process.platform && item.arch === process.arch,
  );
  if (target === undefined) {
    throw new Error("packaged Desktop native target is missing");
  }
  return {
    appAsarSha256: await sha256(join(resourcesDir, "app.asar")),
    nativeManifestSha256: await sha256(
      join(nativeDir, "runtime-artifacts.json"),
    ),
    systemServiceSha256: await sha256(
      join(nativeDir, ...target.systemService.path.split("/")),
    ),
    credentialManifestSha256: await sha256(
      join(credentialDir, "desktop-credential-artifact.json"),
    ),
    keyringSha256: await sha256(join(credentialDir, "keyring.node")),
  };
}

async function sha256(path) {
  return createHash("sha256")
    .update(await readFile(path))
    .digest("hex");
}

function run(command, environment, timeoutMs, receiptPath, behavior = {}) {
  return new Promise((resolve, reject) => {
    let settled = false;
    let stdout = "";
    let stderr = "";
    const child = spawn(command, behavior.args ?? [], {
      env: createDesktopProofProcessEnvironment(process.env, environment),
      stdio: ["ignore", "pipe", "pipe"],
      detached: process.platform !== "win32",
    });
    child.stdout.setEncoding("utf8");
    child.stderr.setEncoding("utf8");
    child.stdout.on("data", (chunk) => {
      stdout = appendBounded(stdout, chunk);
      if (settled || behavior.onStdout === undefined) return;
      try {
        behavior.onStdout(stdout);
      } catch (error) {
        settled = true;
        clearTimeout(timeout);
        void terminateProcessTree(child).finally(() => reject(error));
      }
    });
    child.stderr.on("data", (chunk) => {
      stderr = appendBounded(stderr, chunk);
    });
    const timeout = setTimeout(() => {
      if (settled) return;
      settled = true;
      void terminateProcessTree(child).finally(() => {
        reject(
          new Error(
            `packaged Desktop exceeded ${timeoutMs}ms${formatChildOutput(stdout, stderr)}`,
          ),
        );
      });
    }, timeoutMs);
    child.once("error", (error) => {
      if (settled) return;
      settled = true;
      clearTimeout(timeout);
      reject(error);
    });
    child.once("exit", async (code, signal) => {
      if (settled) return;
      settled = true;
      clearTimeout(timeout);
      const runtimeReceipt = await readOptionalReceipt(receiptPath);
      const exitError = desktopProofProcessExitError({
        code,
        signal,
        runtimeReceipt,
        stdout,
        stderr,
      });
      if (exitError === undefined) resolve({ stdout, stderr });
      else reject(exitError);
    });
  });
}

export function desktopProofProcessExitError({
  code,
  signal,
  runtimeReceipt,
  stdout = "",
  stderr = "",
}) {
  if (code === 0 && runtimeReceipt.length > 0) return undefined;
  const missingReceipt =
    code === 0 && runtimeReceipt.length === 0
      ? " without required runtime receipt"
      : "";
  return new Error(
    `packaged Desktop exited with ${signal ?? code}${missingReceipt}${formatChildOutput(stdout, stderr, runtimeReceipt)}`,
  );
}

export function createDesktopProofProcessEnvironment(
  inheritedEnvironment,
  proofEnvironment,
) {
  const environment = { ...inheritedEnvironment };
  for (const key of DESKTOP_PROOF_ENVIRONMENT_KEYS) {
    delete environment[key];
  }
  return { ...environment, ...proofEnvironment };
}

async function readOptionalReceipt(path) {
  if (path === undefined) return "";
  try {
    return (await readFile(path, "utf8")).trim();
  } catch {
    return "";
  }
}

async function assertNoOwnedProcess(userDataDir) {
  await new Promise((resolve) => setTimeout(resolve, 250));
  const commands =
    process.platform === "win32"
      ? await commandOutput("powershell.exe", [
          "-NoProfile",
          "-NonInteractive",
          "-Command",
          "Get-CimInstance Win32_Process | Select-Object -ExpandProperty CommandLine",
        ])
      : await commandOutput("ps", ["-ax", "-o", "command="]);
  if (commands.includes(userDataDir)) {
    throw new Error("Desktop left an owned process after shutdown");
  }
  const reports = (await readdir(userDataDir)).filter(name => /^acceptance-\d+\.json$/.test(name));
  if (!reports.length) throw new Error("Desktop acceptance shutdown evidence is missing");
  for (const name of reports) {
    const evidence = JSON.parse(await readFile(join(userDataDir, name), "utf8"));
    assertDesktopIsolationEvidence(evidence, { suite: evidence.suite, interactive: evidence.mode === "interactive" });
  }
}

function commandOutput(command, args) {
  return new Promise((resolve, reject) => {
    const child = spawn(command, args, { stdio: ["ignore", "pipe", "pipe"] });
    let output = "";
    child.stdout.setEncoding("utf8");
    child.stdout.on("data", (chunk) => {
      output = appendBounded(output, chunk);
    });
    child.once("error", reject);
    child.once("exit", (code) => {
      if (code === 0) resolve(output);
      else reject(new Error(`${command} process audit exited with ${code}`));
    });
  });
}

function terminateProcessTree(child) {
  if (child.pid === undefined) return Promise.resolve();
  if (process.platform !== "win32") {
    try {
      process.kill(-child.pid, "SIGKILL");
    } catch (error) {
      if (error.code !== "ESRCH") return Promise.reject(error);
    }
    return Promise.resolve();
  }
  return new Promise((resolve) => {
    const cleanup = spawn("taskkill", ["/PID", String(child.pid), "/T", "/F"], {
      windowsHide: true,
      stdio: "ignore",
    });
    cleanup.once("error", () => resolve());
    cleanup.once("exit", () => resolve());
  });
}

function appendBounded(current, chunk) {
  return `${current}${chunk}`.slice(-1024 * 1024);
}

function formatChildOutput(stdout, stderr, runtimeReceipt = "") {
  const details = [
    stdout.trim().length === 0 ? undefined : `stdout:\n${stdout.trim()}`,
    stderr.trim().length === 0 ? undefined : `stderr:\n${stderr.trim()}`,
    runtimeReceipt.length === 0
      ? undefined
      : `runtime receipt:\n${runtimeReceipt}`,
  ].filter(Boolean);
  return details.length === 0 ? "" : `\n${details.join("\n")}`;
}


async function reuseDesktopProofPackage() {
  const integration = JSON.parse(await readFile(join(distributionRoot, "desktop-report.json"), "utf8"));
  if (integration.ok !== true || integration.acceptance?.suite !== "integration" || integration.acceptance?.mode !== "background" ||
      integration.host?.platform !== process.platform || integration.host?.arch !== process.arch) throw new Error("Run the background installed Desktop proof before native/performance acceptance");
  const entries = await readdir(packageOutputDir, { withFileTypes: true });
  const name = entries.find(entry => entry.isDirectory() && entry.name.endsWith(`-${process.platform}-${process.arch}`))?.name;
  if (!name) throw new Error("Installed Desktop package is missing");
  const packageDir = join(packageOutputDir, name);
  const packaged = await auditPackagedDesktop({ packageDir, stagedNativeDir: nativeArtifactDir, stagedCredentialDir: credentialArtifactDir });
  if (JSON.stringify(await hashImmutableResources(packageDir)) !== JSON.stringify(integration.immutableResources)) throw new Error("Desktop package differs from the background proof artifact");
  return { staging: integration.staging, credential: integration.credential, packaged };
}
