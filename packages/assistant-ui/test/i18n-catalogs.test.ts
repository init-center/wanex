import { expect, it } from "vite-plus/test";
import { appResources, createAppI18n } from "../src/i18n/instance.js";

function flatten(value: object, prefix = ""): Record<string, string> {
  return Object.fromEntries(Object.entries(value).flatMap(([key, entry]) => {
    const path = prefix ? `${prefix}.${key}` : key;
    return typeof entry === "string" ? [[path, entry]] : Object.entries(flatten(entry, path));
  }));
}
const logical = (key: string) => key.replace(/_(one|other)$/, "");
const parameters = (text: string) => [...text.matchAll(/{{\s*([^}]+)\s*}}/g)].map(match => match[1]!.split(",")[0]!.trim()).sort();

it("bundles matching keys and parameters for every first-party UI namespace", () => {
  const en = flatten(appResources.en), zh = flatten(appResources["zh-CN"]);
  expect([...new Set(Object.keys(en).map(logical))].sort()).toEqual([...new Set(Object.keys(zh).map(logical))].sort());
  for (const [key, text] of Object.entries(en)) {
    const translated = zh[key] ?? zh[`${logical(key)}_other`];
    expect(translated, key).toBeDefined();
    expect(parameters(translated!), key).toEqual(parameters(text));
    expect(text.trim(), key).not.toBe("");
    expect(translated!.trim(), key).not.toBe("");
  }
  for (const [locale, values] of [["en", en], ["zh-CN", zh]] as const) {
    const plurals = new Set(Object.keys(values).filter(key => /_(one|other)$/.test(key)).map(logical));
    for (const key of plurals) for (const category of new Intl.PluralRules(locale).resolvedOptions().pluralCategories) {
      expect(values[`${key}_${category}`], `${locale}:${key}:${category}`).toBeDefined();
    }
    for (const text of Object.values(values)) expect(text).not.toMatch(/<[^>]+>|\$t\(/);
  }
});

it("renders zero, singular and plural operation counts and durable elapsed deltas", () => {
  for (const count of [0, 1, 2, 1000]) {
    const en = createAppI18n("en").getFixedT("en", "conversation");
    const zh = createAppI18n("zh-CN").getFixedT("zh-CN", "conversation");
    expect(en("counts.read", { count })).toBe(`${count} file read${count === 1 ? "" : "s"}`);
    expect(zh("counts.read", { count })).toBe(`读取 ${count} 次文件`);
    expect(zh("seconds", { count })).toBe(`${count}秒`);
  }
});
