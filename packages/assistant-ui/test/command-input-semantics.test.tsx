// @vitest-environment happy-dom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { I18nextProvider } from "react-i18next";
import { afterEach, beforeEach, expect, it, vi } from "vite-plus/test";
import type { CommandInputControl, CommandInputIssueMessage, CommandInputObjectControl } from "../src/application/commands/input/model.js";
import { projectCommandInput } from "../src/application/commands/input/projection.js";
import { validateCommandInputDraft, validateCommandInputDraftWithMessages, type CommandInputDraftIssue } from "../src/application/commands/input/validation.js";
import { createAppI18n } from "../src/i18n/instance.js";
import { CommandInputFields, CommandInputIssues, commandInputIssueText, commandInputLabel } from "../src/ui/commands/input.js";

const roots: Root[] = [];
beforeEach(() => vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true));
afterEach(async () => {
  await act(async () => { while (roots.length) roots.pop()!.unmount(); });
  vi.unstubAllGlobals();
  document.body.replaceChildren();
});

const text = { kind: "string", path: "/text", label: "Raw label <unsafe>", required: true } as const;
const number = { kind: "number", path: "/number", label: "Raw number", required: true } as const;
const boolean = { kind: "boolean", path: "/boolean", label: "Raw boolean", required: true } as const;
const object: CommandInputObjectControl = { kind: "object", path: "/", label: "Raw object", required: true, properties: [], minProperties: 0, maxProperties: 10 };
const array = { kind: "array", path: "/array", label: "Raw array", required: true, item: text, minItems: 0, maxItems: 10, uniqueItems: false } as const;

interface ValidationCase {
  readonly code: CommandInputIssueMessage["code"];
  readonly control: CommandInputControl;
  readonly value: unknown;
  readonly path?: string;
  readonly message: string;
  readonly chinese: string;
  readonly limit?: number;
}
const cases: readonly ValidationCase[] = [
  { code: "objectType", control: object, value: [], message: "Raw object must be an object", chinese: "Raw object必须为对象" },
  { code: "minProperties", control: { ...object, minProperties: 2 }, value: {}, limit: 2, message: "Raw object requires at least 2 fields", chinese: "Raw object至少需要 2 个字段" },
  { code: "maxProperties", control: { ...object, maxProperties: 0, properties: [text] }, value: { text: "raw" }, limit: 0, message: "Raw object accepts at most 0 fields", chinese: "Raw object最多接受 0 个字段" },
  { code: "additionalProperty", control: object, value: { "raw/~": true }, path: "/raw~1~0", message: "is not accepted", chinese: "不接受此字段" },
  { code: "required", control: { ...object, properties: [text] }, value: {}, path: "/text", message: "Raw label <unsafe> is required", chinese: "必须填写Raw label <unsafe>" },
  { code: "arrayType", control: array, value: {}, message: "Raw array must be a list", chinese: "Raw array必须为列表" },
  { code: "minItems", control: { ...array, minItems: 2 }, value: [], limit: 2, message: "Raw array requires at least 2 items", chinese: "Raw array至少需要 2 项" },
  { code: "maxItems", control: { ...array, maxItems: 1 }, value: ["a", "b"], limit: 1, message: "Raw array accepts at most 1 items", chinese: "Raw array最多接受 1 项" },
  { code: "uniqueItems", control: { ...array, uniqueItems: true }, value: ["same", "same"], message: "Raw array must contain unique items", chinese: "Raw array中的项目不能重复" },
  { code: "stringType", control: text, value: false, message: "Raw label <unsafe> must be text", chinese: "Raw label <unsafe>必须为文本" },
  { code: "minLength", control: { ...text, minLength: 2 }, value: "x", limit: 2, message: "Raw label <unsafe> must contain at least 2 characters", chinese: "Raw label <unsafe>至少需要 2 个字符" },
  { code: "maxLength", control: { ...text, maxLength: 1 }, value: "xy", limit: 1, message: "Raw label <unsafe> must contain at most 1 characters", chinese: "Raw label <unsafe>最多接受 1 个字符" },
  { code: "enum", control: { ...text, options: ["raw-a"] }, value: "raw-b", message: "Raw label <unsafe> must be an allowed value", chinese: "Raw label <unsafe>必须为允许的值" },
  { code: "numberType", control: number, value: Infinity, message: "Raw number must be a number", chinese: "Raw number必须为数字" },
  { code: "integerType", control: { ...number, kind: "integer" }, value: 1.5, message: "Raw number must be a integer", chinese: "Raw number必须为整数" },
  { code: "minimum", control: { ...number, minimum: -0.25 }, value: -0.5, limit: -0.25, message: "Raw number must be at least -0.25", chinese: "Raw number必须大于或等于 -0.25" },
  { code: "maximum", control: { ...number, maximum: 1 }, value: 2, limit: 1, message: "Raw number must be at most 1", chinese: "Raw number必须小于或等于 1" },
  { code: "exclusiveMinimum", control: { ...number, exclusiveMinimum: 0 }, value: 0, limit: 0, message: "Raw number must be greater than 0", chinese: "Raw number必须大于 0" },
  { code: "exclusiveMaximum", control: { ...number, exclusiveMaximum: 1 }, value: 1, limit: 1, message: "Raw number must be less than 1", chinese: "Raw number必须小于 1" },
  { code: "booleanType", control: boolean, value: "true", message: "Raw boolean must be true or false", chinese: "Raw boolean必须为布尔值" },
  { code: "enum", control: { ...number, options: [1] }, value: 2, message: "Raw number must be an allowed value", chinese: "Raw number必须为允许的值" },
  { code: "enum", control: { ...boolean, options: [true] }, value: false, message: "Raw boolean must be an allowed value", chinese: "Raw boolean必须为允许的值" },
];

it.each(cases)("stamps $code at its source branch while preserving the exact original diagnostic", (test) => {
  const valueBefore = structuredClone(test.value);
  const controlBefore = structuredClone(test.control);
  const legacy = validateCommandInputDraft(test.control, test.value);
  const semantic = validateCommandInputDraftWithMessages(test.control, test.value);
  const expected = { path: test.path ?? test.control.path, message: test.message };
  expect(legacy).toEqual([expected]);
  expect(Object.keys(legacy[0]!)).toEqual(["path", "message"]);
  expect(semantic.map(({ path, message }) => ({ path, message }))).toEqual(legacy);
  expect(semantic[0]!.presentation.code).toBe(test.code);
  if (test.limit !== undefined) expect(semantic[0]!.presentation.params).toMatchObject({ limit: test.limit });
  expect(commandInputIssueText(semantic[0]!, createAppI18n("en").getFixedT(null, "commands"))).toBe(test.message);
  expect(commandInputIssueText(semantic[0]!, createAppI18n("zh-CN").getFixedT(null, "commands"))).toBe(test.chinese);
  expect(test.control).toEqual(controlBefore);
  expect(test.value).toEqual(valueBefore);
});

it("renders every branch in Chinese and keeps raw diagnostics unchanged across switching", async () => {
  const issues = cases.flatMap((test) => validateCommandInputDraftWithMessages(test.control, test.value));
  const raw: CommandInputDraftIssue[] = [
    { path: "/raw", message: "Raw label <unsafe> is required" },
    { path: "/vendor", message: 'Vendor diagnostic <script> & "原文" /tmp/raw.ts' },
  ];
  const originals = structuredClone(raw);
  const i18n = createAppI18n("en");
  const container = document.createElement("div"); document.body.append(container);
  const root = createRoot(container); roots.push(root);
  await act(async () => root.render(<I18nextProvider i18n={i18n}><CommandInputIssues issues={[...issues, ...raw]} /></I18nextProvider>));
  const alert = container.querySelector('[role="alert"]')!;
  expect([...alert.querySelectorAll("li")].map((row) => row.textContent)).toEqual([...cases.map((test) => test.message), ...raw.map((issue) => issue.message)]);
  await act(async () => { await i18n.changeLanguage("zh-CN"); });
  expect(container.querySelector('[role="alert"]')).toBe(alert);
  expect([...alert.querySelectorAll("li")].map((row) => row.textContent)).toEqual([...cases.map((test) => test.chinese), ...raw.map((issue) => issue.message)]);
  expect(container.querySelector("script")).toBeNull();
  expect(raw).toEqual(originals);
});

it("uses semantic evidence instead of matching the English message", () => {
  const issue = validateCommandInputDraftWithMessages({ ...text, minLength: 2 }, "x")[0]!;
  const changed = { ...issue, message: "This raw diagnostic is deliberately unrelated" };
  expect(commandInputIssueText(changed, createAppI18n("zh-CN").getFixedT(null, "commands"))).toBe("Raw label <unsafe>至少需要 2 个字符");
  expect(changed.message).toBe("This raw diagnostic is deliberately unrelated");
});

it("keeps Unicode length, validation order, canonical uniqueness and exact array paths unchanged", () => {
  expect(validateCommandInputDraftWithMessages({ ...text, minLength: 2 }, "\uD83D\uDE00")[0]!.presentation.code).toBe("minLength");
  expect(validateCommandInputDraft({ ...text, minLength: 1, maxLength: 1 }, "\uD83D\uDE00")).toEqual([]);
  const input = projectCommandInput({ type: "object", additionalProperties: false, properties: { rows: {
    type: "array", items: { type: "string", minLength: 2 }, uniqueItems: true, minItems: 1, maxItems: 3,
  } }, required: ["rows"] });
  if (input.mode !== "generated") throw new Error("Expected generated input");
  const value = { rows: ["ok", "x", "x"] };
  const issues = validateCommandInputDraftWithMessages(input.root, value);
  expect(issues.map(({ path, message }) => ({ path, message }))).toEqual([
    { path: "/rows", message: "Rows must contain unique items" },
    { path: "/rows/1", message: "Item must contain at least 2 characters" },
    { path: "/rows/2", message: "Item must contain at least 2 characters" },
  ]);
  expect(issues.map((issue) => issue.presentation.code)).toEqual(["uniqueItems", "minLength", "minLength"]);
  expect(issues[1]!.presentation).toMatchObject({ labelMessage: "item", params: { label: "Item", limit: 2 } });
  expect(commandInputIssueText(issues[1]!, createAppI18n("zh-CN").getFixedT(null, "commands"))).toBe("项目至少需要 2 个字符");
  const nestedItem: CommandInputObjectControl = { ...object, path: "/array/0", properties: [{ ...number, path: "/array/0/a" }, { ...number, path: "/array/0/b" }] };
  const unordered = [{ a: 1, b: 2 }, { b: 2, a: 1 }];
  expect(validateCommandInputDraftWithMessages({ ...array, item: nestedItem, uniqueItems: true }, unordered).map((issue) => issue.presentation.code)).toEqual(["uniqueItems"]);
  expect(value).toEqual({ rows: ["ok", "x", "x"] });
});

it("marks only source-generated defaults and never schema titles that collide with English defaults", () => {
  const input = projectCommandInput({ type: "object", additionalProperties: false, properties: {
    rows: { type: "array", items: { type: "object", additionalProperties: false, properties: {} } },
    "": { type: "string" }, value: { type: "string" },
    custom: { type: "array", title: "Item", description: "Raw schema description", items: { type: "string", title: "Value" } },
    explicit: { type: "string", title: "Command input" }, emptyTitle: { type: "string", title: "" },
  } });
  if (input.mode !== "generated") throw new Error("Expected generated input");
  const t = createAppI18n("zh-CN").getFixedT(null, "commands");
  expect(input.root.label).toBe("Command input");
  expect(input.root.labelMessage).toBe("commandInput");
  expect(commandInputLabel(input.root, t)).toBe("命令输入");
  const property = (name: string) => input.root.properties.find((control) => control.path === "/" + name)!;
  const rows = property("rows");
  if (rows.kind !== "array") throw new Error("Expected array input");
  expect(rows.item.labelMessage).toBe("item");
  expect(commandInputLabel(rows.item, t)).toBe("项目");
  expect(property("").labelMessage).toBe("value");
  expect(commandInputLabel(property(""), t)).toBe("值");
  for (const name of ["value", "custom", "explicit", "emptyTitle"]) expect(property(name).labelMessage).toBeUndefined();
  expect(commandInputLabel(property("value"), t)).toBe("Value");
  expect(commandInputLabel(property("custom"), t)).toBe("Item");
  const custom = property("custom");
  if (custom.kind !== "array") throw new Error("Expected array input");
  expect(custom.item.labelMessage).toBeUndefined();
  expect(commandInputLabel(custom.item, t)).toBe("Value");
  expect(property("custom").description).toBe("Raw schema description");
  expect(commandInputLabel(property("explicit"), t)).toBe("Command input");
  expect(commandInputLabel(property("emptyTitle"), t)).toBe("");
  const explicitRoot = projectCommandInput({ type: "object", title: "Command input", additionalProperties: false });
  if (explicitRoot.mode !== "generated") throw new Error("Expected generated input");
  expect(explicitRoot.root.labelMessage).toBeUndefined();
});

it("localizes generated control labels and semantic errors without resetting drafts or invoking changes", async () => {
  const input = projectCommandInput({ type: "object", additionalProperties: false, properties: { rows: { type: "array", items: { type: "string", minLength: 2 } }, "": { type: "string" } }, required: ["rows", ""] });
  if (input.mode !== "generated") throw new Error("Expected generated input");
  const value = { rows: ["x"], "": "Raw draft" };
  const changed = vi.fn();
  const issues = validateCommandInputDraftWithMessages(input.root, value);
  const i18n = createAppI18n("en");
  const container = document.createElement("div"); document.body.append(container);
  const root = createRoot(container); roots.push(root);
  await act(async () => root.render(<I18nextProvider i18n={i18n}><CommandInputFields control={input.root} value={value} onChange={changed} /><CommandInputIssues issues={issues} /></I18nextProvider>));
  const draft = container.querySelector<HTMLInputElement>('[data-ui-command-field="/rows"] input')!;
  draft.focus();
  expect(container.textContent).toContain("Item");
  expect(container.textContent).toContain("Value");
  await act(async () => { await i18n.changeLanguage("zh-CN"); });
  expect(container.querySelector('[data-ui-command-field="/rows"] input')).toBe(draft);
  expect(document.activeElement).toBe(draft);
  expect(draft.value).toBe("x");
  expect(container.textContent).toContain("项目");
  expect(container.textContent).toContain("值");
  expect(container.querySelector('[role="alert"]')!.textContent).toBe("项目至少需要 2 个字符");
  expect(container.textContent).toContain("Rows");
  expect(changed).not.toHaveBeenCalled();
  expect(value).toEqual({ rows: ["x"], "": "Raw draft" });
});

it("keeps both validation entry points empty for identical valid input", () => {
  const input = projectCommandInput({ type: "object", additionalProperties: false, properties: {
    amount: { type: "integer", minimum: 0, maximum: 5, enum: [0, 5] },
    enabled: { type: "boolean", enum: [true] }, text: { type: "string", minLength: 1, maxLength: 4, enum: ["raw"] },
  }, required: ["amount", "enabled", "text"] });
  if (input.mode !== "generated") throw new Error("Expected generated input");
  const value = { amount: 0, enabled: true, text: "raw" };
  expect(validateCommandInputDraft(input.root, value)).toEqual([]);
  expect(validateCommandInputDraftWithMessages(input.root, value)).toEqual([]);
});
