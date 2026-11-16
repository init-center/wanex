import { expect, it } from "vite-plus/test";
import { planSurrounds } from "../src/ui/conversation/plan-surrounds.js";

it("retains commentary and authorized resources around a plan split across text parts", () => {
  const image = { key: "image", type: "resource" as const, resourceId: "portrait", sha256: "abc", sizeBytes: 1, kind: "image" as const };
  const parts = [
    { key: "first", type: "text" as const, text: "Before **the plan**.\n<proposed_" },
    { key: "second", type: "text" as const, text: "plan>\n# Plan\n1. Read\n</proposed_plan>\nAfter the plan." },
    image,
  ];
  expect(planSurrounds(parts)).toEqual({
    before: [{ ...parts[0], text: "Before **the plan**.\n" }],
    after: [{ ...parts[1], text: "After the plan." }, image],
  });
});

it("keeps fenced examples and rejects ambiguous or unfinished plan delimiters", () => {
  const example = "```xml\n<proposed_plan>\nExample\n</proposed_plan>\n```\n";
  const parts = [{ key: "text", type: "text" as const, text: example + "<proposed_plan>\n1. Read\n</proposed_plan>" }];
  expect(planSurrounds(parts)?.before).toEqual([{ ...parts[0], text: example }]);
  expect(planSurrounds([{ ...parts[0]!, text: "<proposed_plan>\n1. Read" }])).toBeUndefined();
  expect(planSurrounds([{ ...parts[0]!, text: parts[0]!.text + "\n<proposed_plan>\nOther\n</proposed_plan>" }])).toBeUndefined();
});
