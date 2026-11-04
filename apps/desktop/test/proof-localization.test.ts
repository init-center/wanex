import { expect, it, vi } from "vite-plus/test";
import type { Controller, Snapshot } from "@wanex/assistant-ui";
import { desktopProofClientLanguages, prepareDesktopProofLanguage } from "../src/acceptance/localization.js";
import { createDesktopNativeLocalization } from "../src/localization/native.js";

it("keeps actual device languages outside the English fixture", () => {
  const device = ["zh-Hans-CN", "en-CN"];
  const languages = desktopProofClientLanguages(device, false);
  expect(languages).toEqual(device);
  expect(languages).not.toBe(device);
  expect(createDesktopNativeLocalization(languages).state.locale).toBe("zh-CN");
});

it("keeps remote system fallback English only in the original isolated proof", () => {
  const languages = desktopProofClientLanguages(["zh-Hans-CN", "en-CN"], true);
  const native = createDesktopNativeLocalization(languages);
  native.restorePreference(undefined);
  expect(native.state).toEqual({ locale: "en", clientLanguages: ["en"] });
  native.restorePreference("zh-CN");
  expect(native.state.locale).toBe("zh-CN");
});

it("does not override device or persisted language in a normal application", async () => {
  const dispatchAction = vi.fn<Controller["dispatchAction"]>();
  await prepareDesktopProofLanguage({ dispatchAction }, false);
  expect(dispatchAction).not.toHaveBeenCalled();
});

it("pins only the isolated English proof using the canonical preference action", async () => {
  const dispatchAction = vi.fn<Controller["dispatchAction"]>(async action => ({ ok: true, action: action.type, snapshot: {} as Snapshot }));
  await prepareDesktopProofLanguage({ dispatchAction }, true);
  expect(dispatchAction).toHaveBeenCalledExactlyOnceWith({ type: "update-preferences", input: { preferences: { language: "en" } } });
});

it("does not silently continue an English proof if its preference write fails", async () => {
  const dispatchAction = vi.fn<Controller["dispatchAction"]>(async action => ({ ok: false, action: action.type, message: "Not saved", snapshot: {} as Snapshot }));
  await expect(prepareDesktopProofLanguage({ dispatchAction }, true)).rejects.toThrow("Desktop proof language preference was not accepted");
  expect(dispatchAction).toHaveBeenCalledTimes(1);
});
