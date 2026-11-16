import { expect, it } from "vite-plus/test";
import { parseSurfacePreferencesPatch } from "../src/surface/input/navigation.js";

it("accepts only supported explicit language preferences at the surface boundary", () => {
  for (const language of ["system", "en", "zh-CN"]) {
    expect(parseSurfacePreferencesPatch({ preferences: { language } })).toEqual({ preferences: { language } });
  }
  for (const language of [null, "", "zh", "zh-Hant", "en-US", "fr", 1, {}, []]) {
    expect(() => parseSurfacePreferencesPatch({ preferences: { language } })).toThrow();
  }
  expect(parseSurfacePreferencesPatch({ preferences: { theme: "dark" } })).toEqual({ preferences: { theme: "dark" } });
});

it("requires an explicit boolean for optional composer predictions", () => {
  for (const composerPredictions of [true, false]) expect(parseSurfacePreferencesPatch({ preferences: { composerPredictions } })).toEqual({ preferences: { composerPredictions } });
  for (const composerPredictions of [null, "true", 1, {}, []]) expect(() => parseSurfacePreferencesPatch({ preferences: { composerPredictions } })).toThrow();
});

it("rejects malformed suggestion responses at the renderer boundary", async () => {
  const { isComposerPredictionResult } = await import("../src/composer-predictions.js");
  const value = { kind: "assistant.composer-prediction", operationId: "operation", text: "Continue with the plan" };
  expect(isComposerPredictionResult(value)).toBe(true);
  for (const fields of [{ usage: [] }, { operationId: "" }, { usage: { inputTokens: -1 } }, { text: "hidden\u007f" }, { text: "a".repeat(241) }, { secret: "unexpected" }]) expect(isComposerPredictionResult({ ...value, ...fields })).toBe(false);
});

it("keeps palette independent of mode and rejects unknown palettes at the surface", () => {
  for (const palette of ["moon", "sand", "jade", "ink"]) expect(parseSurfacePreferencesPatch({ preferences: { palette } })).toEqual({ preferences: { palette } });
  for (const palette of [null, "", "purple", "Moon", 1, [], {}]) expect(() => parseSurfacePreferencesPatch({ preferences: { palette } })).toThrow();
});

it("validates motion and bounded unique pinned session identities without changing other preferences", () => {
  for (const motion of ["full", "reduce"]) expect(parseSurfacePreferencesPatch({ preferences: { motion } })).toEqual({ preferences: { motion } });
  const pinnedSessions = ["session-one", "会话二"];
  expect(parseSurfacePreferencesPatch({ preferences: { pinnedSessions } })).toEqual({ preferences: { pinnedSessions } });
  for (const motion of [null, "none", 1, []]) expect(() => parseSurfacePreferencesPatch({ preferences: { motion } })).toThrow();
  for (const pins of [null, "session-one", [""], ["one", "one"], [1], ["文".repeat(86)], Array.from({ length: 257 }, (_, i) => String(i))]) {
    expect(() => parseSurfacePreferencesPatch({ preferences: { pinnedSessions: pins } })).toThrow();
  }
  expect(parseSurfacePreferencesPatch({ preferences: { pinnedSessions: [] } })).toEqual({ preferences: { pinnedSessions: [] } });
});


it("validates send shortcuts and explicit reasoning visibility without changing defaults", () => {
  for (const sendKey of ["enter", "mod-enter"]) expect(parseSurfacePreferencesPatch({ preferences: { sendKey } })).toEqual({ preferences: { sendKey } });
  for (const showReasoning of [true, false]) expect(parseSurfacePreferencesPatch({ preferences: { showReasoning } })).toEqual({ preferences: { showReasoning } });
  for (const sendKey of [null, "cmd", 0, {}, []]) expect(() => parseSurfacePreferencesPatch({ preferences: { sendKey } })).toThrow();
  for (const showReasoning of [null, "false", 0, {}, []]) expect(() => parseSurfacePreferencesPatch({ preferences: { showReasoning } })).toThrow();
  expect(parseSurfacePreferencesPatch({ preferences: {} })).toEqual({ preferences: {} });
});
