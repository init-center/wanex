import { expect, it } from "vite-plus/test";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { mkdtemp, writeFile, rm } from "node:fs/promises";
import { parseDesktopProofOptions, acceptanceEnvironment } from "../scripts/acceptance/plan.mjs";
import { assertDesktopIsolationEvidence } from "../scripts/proof.mjs";
import { assertDesktopAcceptanceShutdown } from "../scripts/acceptance/evidence.mjs";

it("defaults to one background functional run and admits native/performance only explicitly", () => {
  expect(parseDesktopProofOptions([])).toEqual({ suite: "integration", interactive: false, sampleCount: 1 });
  expect(parseDesktopProofOptions(["--", "--suite", "performance", "--interactive"])).toEqual({ suite: "performance", interactive: true, sampleCount: 5 });
  expect(parseDesktopProofOptions(["--suite", "native", "--interactive"]).suite).toBe("native");
  expect(() => parseDesktopProofOptions(["--suite", "native"])).toThrow("--interactive");
  expect(() => parseDesktopProofOptions(["--suite", "other"])).toThrow("unknown");
  expect(acceptanceEnvironment({ KEEP: "ok", WANEX_DESKTOP_ACCEPTANCE_MODE: "interactive", WANEX_DESKTOP_ACCEPTANCE_SUITE: "native" }, { userDataPath: tmpdir() }))
    .toMatchObject({ KEEP: "ok", WANEX_DESKTOP_ACCEPTANCE_MODE: "background", WANEX_DESKTOP_ACCEPTANCE_SUITE: "integration" });
});

it("requires the actual process's shutdown receipt and rejects late isolation violations", async () => {
  const path = await mkdtemp(join(tmpdir(), "wanex-shutdown-evidence-"));
  const options = parseDesktopProofOptions([]);
  const evidence = { mode: "background", suite: "integration", systemEffects: "controlled", clipboard: "blocked",
    windowsCreated: 1, windowsShown: 0, windowsFocused: 0, pendingDialogs: 0, violations: [] };
  try {
    await expect(assertDesktopAcceptanceShutdown(path, 123, options)).rejects.toThrow();
    await writeFile(join(path, "acceptance-123.json"), JSON.stringify(evidence));
    await expect(assertDesktopAcceptanceShutdown(path, 123, options)).resolves.toEqual(evidence);
    await expect(assertDesktopAcceptanceShutdown(path, 124, options)).rejects.toThrow();
    await writeFile(join(path, "acceptance-123.json"), JSON.stringify({ ...evidence, violations: ["window_focused"] }));
    await expect(assertDesktopAcceptanceShutdown(path, 123, options)).rejects.toThrow("isolation evidence");
  } finally { await rm(path, { recursive: true, force: true }); }
});


it("does not accept foreground or unisolated evidence as a background proof", () => {
  const evidence = { mode: "background", suite: "integration", systemEffects: "controlled", clipboard: "blocked", windowsCreated: 1,
    windowsShown: 0, windowsFocused: 0, pendingDialogs: 0, violations: [] };
  expect(() => assertDesktopIsolationEvidence(evidence, parseDesktopProofOptions([]))).not.toThrow();
  for (const change of [{ windowsShown: 1 }, { windowsFocused: 1 }, { pendingDialogs: 1 }, { violations: ["dialog"] },
    { systemEffects: "native" }, { mode: "interactive" }, { suite: "native" }, { clipboard: "native" }, { windowsCreated: undefined }]) {
    expect(() => assertDesktopIsolationEvidence({ ...evidence, ...change }, parseDesktopProofOptions([]))).toThrow("isolation evidence");
  }
});
