import { describe, expect, it } from "vite-plus/test";
import { activityEn, activityZhCN, createLocalization } from "@wanex/assistant/localization";

describe("first-party semantic activity resources", () => {
  it("keeps keys and interpolation variables aligned across languages", () => {
    expect(Object.keys(activityZhCN).sort()).toEqual(Object.keys(activityEn).sort());
    for (const key of Object.keys(activityEn) as (keyof typeof activityEn)[]) {
      const variables = (value: string) => [...value.matchAll(/\{\{(\w+)\}\}/g)].map(match => match[1]).sort();
      expect(variables(activityZhCN[key]), key).toEqual(variables(activityEn[key]));
    }
  });
  it("translates source codes without translating interpolated user content or mutating another root", async () => {
    const english = createLocalization("en"), chinese = createLocalization("zh-CN");
    expect(english.t("read_file", { ns: "activity" })).toBe("Read file");
    expect(chinese.t("read_file", { ns: "activity" })).toBe("读取文件");
    expect(english.t("more_entries", { ns: "activity", count: 1 })).toBe("1 more entry not shown");
    expect(english.t("more_entries", { ns: "activity", count: 2 })).toBe("2 more entries not shown");
    expect(chinese.t("more_entries", { ns: "activity", count: 2 })).toBe("另有 2 个条目未显示");
    expect(chinese.t("roots_applied", { ns: "activity", completed: 1, total: 3 })).toBe("已应用 1/3 个目录的更改");
    await chinese.changeLanguage("en");
    expect(english.language).toBe("en");
    expect(activityZhCN.read_file).toBe("读取文件");
  });
});
