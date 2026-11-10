import { expect, it } from "vite-plus/test";
import { createUserInputTool, parseUserInputQuestions } from "../src/tools/user-input.js";
import { normalizeToolActivityPresentation } from "@wanex/protocol";

const question = { id: "scope", question: "Choose scope", options: [{id:"one",label:"One page"},{id:"all",label:"All pages"}] };
it.each([
  {}, {questions:[]}, {questions:Array(4).fill(question)},
  {questions:[question,question]},
  {questions:[{...question,id:"__ bad"}]},
  {questions:[{...question,options:[question.options[0],question.options[0]]}]},
  {questions:[{...question,options:Array(5).fill(question.options[0])}]},
  {questions:[{...question,question:"\u0000"}]},
  {questions:[{...question,permission:"allow"}]},
  {questions:[{...question,options:[{...question.options[0],description:""}]}]},
])("rejects malformed or unbounded questions %j", value => {
  expect(() => parseUserInputQuestions(value)).toThrow();
});
it("admits open text and normalizes multiline question evidence without changing the question", () => {
  const input = {questions:[{...question,question:"选择范围\n再补充说明",options:[]}]};
  expect(parseUserInputQuestions(input)).toEqual(input.questions);
  expect(normalizeToolActivityPresentation(createUserInputTool().presentCall!(input))).toMatchObject({targets:["选择范围 再补充说明"]});
});
it.each(["问".repeat(1000), "🧭".repeat(1000)])("bounds multilingual previews by UTF-8 bytes without truncating the actual question", value => {
  const input = { questions: [{ ...question, question: value }] };
  const presentation = normalizeToolActivityPresentation(createUserInputTool().presentCall!(input));
  expect(Buffer.byteLength(presentation.targets![0]!)).toBeLessThanOrEqual(1024);
  expect(presentation.targets![0]).toMatch(/…$/u);
  expect(presentation.targets![0]).not.toContain("�");
  expect(parseUserInputQuestions(input)[0]?.question).toBe(value);
});
