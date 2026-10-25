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
