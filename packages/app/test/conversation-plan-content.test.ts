import { expect, it } from "vite-plus/test";
import { conversationPlanContent } from "../src/workflows/plan/conversation-content.js";
it("keeps bounded Unicode titles intact and uses a nonempty fallback", () => {
  const title = "读".repeat(499) + "🌙";
  expect(conversationPlanContent(`# ${title} extra\n1. Read`).title).toBe(title);
  expect(conversationPlanContent("#\n1. Read").title).toBe("Plan");
});
it("extracts explicit steps without treating nested numbering or fenced examples as steps", () => {
  const text =
    "# Composer\n\nKeep reading intact.\n\n1. Inspect\n   Read the current state.\n   ```text\n   1. example\n   ```\n2. Implement\n   - Preserve the draft\n3. Verify";
  expect(conversationPlanContent(text)).toEqual({
    title: "Composer",
    summary: "# Composer\n\nKeep reading intact.",
    steps: [
      {
        id: "step_1",
        title: "Inspect",
        detail: "Read the current state.\n```text\n1. example\n```",
      },
      { id: "step_2", title: "Implement", detail: "- Preserve the draft" },
      { id: "step_3", title: "Verify" },
    ],
  });
});
it.each([
  "# Plan\nDo the work",
  "# Plan\n```md\n1. example\n```",
  "# Plan\n1. Read\n3. Write",
  "# Plan\n1. Read\n\n## Risks\nBe careful",
])("preserves ambiguous Markdown as a whole step: %s", (text) => {
  const value = conversationPlanContent(text);
  expect(value.summary).toBe(text);
  expect(value.steps).toEqual([{ id: "implement", title: "Plan" }]);
});
