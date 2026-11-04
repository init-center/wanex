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
