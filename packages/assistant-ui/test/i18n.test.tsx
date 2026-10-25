// @vitest-environment happy-dom
import { act, useState } from "react";
import { createRoot } from "react-dom/client";
import { expect, it, vi } from "vite-plus/test";
import { en } from "../src/i18n/en.js";
import { zhCN } from "../src/i18n/zh-CN.js";
import { resolveLocale } from "../src/i18n/locale.js";
import { createAppI18n } from "../src/i18n/instance.js";
import { AppLanguageProvider, useAppTranslation } from "../src/i18n/provider.js";

it("resolves client language order and scripts without claiming traditional Chinese support", () => {
  for (const language of ["zh", "zh-CN", "zh-SG", "zh-Hans", "zh-Hans-TW"]) expect(resolveLocale("system", [language])).toBe("zh-CN");
  for (const language of ["zh-TW", "zh-HK", "zh-MO", "zh-Hant", "zh-Hant-CN"]) {
    expect(resolveLocale(undefined, [language])).toBe("en");
    expect(resolveLocale("system", [language, "zh-CN"])).toBe("zh-CN");
  }
  expect(resolveLocale("system", ["fr", "not_a_locale", "en-GB", "zh"])).toBe("en");
  expect(resolveLocale("system", ["", "de", "zh-CN", "en"])).toBe("zh-CN");
  expect(resolveLocale("system", [])).toBe("en");
  expect(resolveLocale("en", ["zh"])).toBe("en");
  expect(resolveLocale("zh-CN", ["en"])).toBe("zh-CN");
});

function flatten(value: object, prefix = ""): Record<string, string> {
  return Object.fromEntries(Object.entries(value).flatMap(([key, entry]) => {
    const path = prefix ? `${prefix}.${key}` : key;
    return typeof entry === "string" ? [[path, entry]] : Object.entries(flatten(entry, path));
  }));
}
const logicalKey = (key: string) => key.replace(/_(one|other)$/, "");
const parameters = (value: string) => [...value.matchAll(/{{\s*([^}]+)\s*}}/g)].map(match => match[1]!.split(",")[0]!.trim()).sort();

it("has matching logical keys, placeholders and all locale-specific plural branches", () => {
  const english = flatten(en), chinese = flatten(zhCN);
  expect([...new Set(Object.keys(english).map(logicalKey))].sort()).toEqual([...new Set(Object.keys(chinese).map(logicalKey))].sort());
  for (const [key, text] of Object.entries(english)) {
    expect(parameters(text)).toEqual(parameters(chinese[key] ?? chinese[`${logicalKey(key)}_other`]!));
    expect(text.trim()).not.toBe("");
  }
  for (const [locale, catalog] of [["en", english], ["zh-CN", chinese]] as const) {
    for (const category of new Intl.PluralRules(locale).resolvedOptions().pluralCategories) {
      expect(catalog[`operations.unchangedLines_${category}`]).toBeDefined();
    }
    for (const text of Object.values(catalog)) expect(text).not.toMatch(/<[^>]+>|\$t\(/);
  }
  expect(Object.keys(en.operations.notices)).toEqual(Object.keys(zhCN.operations.notices));
});

it("initializes offline and synchronously with typed keys, Intl plurals and isolated stores", async () => {
  const english = createAppI18n("en"), chinese = createAppI18n("zh-CN");
  expect(english.isInitialized).toBe(true);
  expect(chinese.isInitialized).toBe(true);
  expect(english.t("unchangedLines", { ns: "operations", count: 1 })).toBe("1 unchanged line");
  expect(english.t("unchangedLines", { ns: "operations", count: 1000 })).toBe("1,000 unchanged lines");
  expect(chinese.t("unchangedLines", { ns: "operations", count: 1000 })).toBe("1,000行未更改");
  for (const count of [0, 1, 2]) expect(chinese.t("unchangedLines", { ns: "operations", count })).toBe(`${count}行未更改`);
  english.addResource("en", "common", "copied", "LOCAL_OVERRIDE");
  expect(createAppI18n("en").t("copied")).toBe("Copied");
  await english.changeLanguage("zh-CN");
  expect(chinese.language).toBe("zh-CN");
  expect(english.options.backend).toBeUndefined();
  if (false) {
    // @ts-expect-error Missing product keys must fail the TypeScript gate.
    english.t("nonexistentProductKey");
    // @ts-expect-error Keys cannot leak across namespaces.
    english.t("copyCode", { ns: "operations" });
  }
});

it("keeps independent roots, DOM identity, drafts and focus across language changes", async () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  const a = document.createElement("div"), b = document.createElement("div"); document.body.append(a, b);
  const first = createRoot(a), second = createRoot(b);
  let mounts = 0;
  function Content() {
    const { t } = useAppTranslation("common");
    const [draft, setDraft] = useState(() => { mounts++; return "draft bytes"; });
    return <><span>{t("copied")}</span><input value={draft} onChange={e => setDraft(e.target.value)} /></>;
  }
  try {
    await act(async () => { first.render(<AppLanguageProvider locale="en"><Content /></AppLanguageProvider>); second.render(<AppLanguageProvider locale="en"><Content /></AppLanguageProvider>); });
    const input = a.querySelector("input")!; input.focus();
    await act(async () => first.render(<AppLanguageProvider locale="zh-CN"><Content /></AppLanguageProvider>));
    expect(a.textContent).toBe("已复制"); expect(b.textContent).toBe("Copied");
    expect(a.querySelector("input")).toBe(input); expect(input.value).toBe("draft bytes");
    expect(document.activeElement).toBe(input); expect(mounts).toBe(2);
  } finally { await act(async () => { first.unmount(); second.unmount(); }); a.remove(); b.remove(); vi.unstubAllGlobals(); }
});
