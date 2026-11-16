import { expect, it } from "vite-plus/test";
import { sessionDateLabel } from "../src/ui/navigation/recency.js";
it("formats canonical local days across midnight without a relative-time timer", () => {
  const now = new Date(2026, 10, 15, 0, 5).getTime();
  expect(sessionDateLabel(new Date(2026, 10, 15, 0, 1).getTime(), "en", "Yesterday", now)).toBe("00:01");
  expect(sessionDateLabel(new Date(2026, 10, 14, 23, 59).getTime(), "en", "Yesterday", now)).toBe("Yesterday");
  expect(sessionDateLabel(new Date(2026, 10, 13, 23, 59).getTime(), "en", "Yesterday", now)).toBe("Nov 13");
  expect(sessionDateLabel(new Date(2025, 10, 13).getTime(), "en", "Yesterday", now)).toBe("Nov 13, 2025");
  for (const value of [NaN, Infinity, -1, 1e20]) expect(sessionDateLabel(value, "en", "Yesterday", now)).toBeUndefined();
});
it("recognizes yesterday through daylight-saving local-calendar boundaries", () => {
  const now = new Date(2026, 10, 2, 0, 30).getTime();
  const yesterday = new Date(2026, 10, 1, 0, 5).getTime();
  expect(sessionDateLabel(yesterday, "zh-CN", "昨天", now)).toBe("昨天");
});
