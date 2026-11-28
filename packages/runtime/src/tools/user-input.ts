import type { JsonValue, UserInputQuestion } from "@wanex/protocol";
import { createToolRuntimeBinding } from "./evidence.js";
import type { ToolDefinition } from "./types.js";

function object(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}
function text(value: unknown, max: number): value is string {
  return (
    typeof value === "string" &&
    value.trim().length > 0 &&
    [...value].length <= max &&
    !/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f-\u009f]/u.test(value)
  );
}
function id(value: unknown): value is string {
  return typeof value === "string" && /^[a-zA-Z0-9_-]{1,64}$/.test(value);
}
function questionPreview(question: string): string {
  const line = question.replace(/\s+/gu, " ").trim();
  if (Buffer.byteLength(line) <= 1024) return line;
  let preview = "";
  for (const character of line) {
    if (Buffer.byteLength(preview) + Buffer.byteLength(character) > 1021) break;
    preview += character;
  }
  return `${preview}…`;
}
export function parseUserInputQuestions(value: unknown): readonly UserInputQuestion[] {
  if (
    !object(value) ||
    Object.keys(value).some((key) => key !== "questions") ||
    !Array.isArray(value.questions) ||
    value.questions.length < 1 ||
    value.questions.length > 3 ||
    Buffer.byteLength(JSON.stringify(value)) > 24_576
  )
    throw new Error("Ask one to three bounded questions");
  const ids = new Set<string>();
  for (const question of value.questions) {
    if (
      !object(question) ||
      Object.keys(question).some((key) => !["id", "question", "options"].includes(key)) ||
      !id(question.id) ||
      ids.has(question.id) ||
      !text(question.question, 1000) ||
      !Array.isArray(question.options) ||
      question.options.length > 4
    )
      throw new Error("Invalid question");
    ids.add(question.id);
    const options = new Set<string>();
    for (const option of question.options) {
      if (
        !object(option) ||
        Object.keys(option).some((key) => !["id", "label", "description"].includes(key)) ||
        !id(option.id) ||
        options.has(option.id) ||
        !text(option.label, 120) ||
        (option.description !== undefined && !text(option.description, 240))
      )
        throw new Error("Invalid answer option");
      options.add(option.id);
    }
  }
  return value.questions as unknown as readonly UserInputQuestion[];
}

export function createUserInputTool(): ToolDefinition {
  return {
    name: "request_user_input",
    description:
      "Ask the user when a necessary decision cannot be resolved from available context. Prefer one concise question with 2–4 mutually exclusive short options; options may be empty for free text. Free text is always supported. Ask at most three related questions. This suspends execution until an explicit answer or skip; call this tool alone in its batch. Do not repeat the question in ordinary prose. Do not ask for permission here: answers never grant tool or file authority. A skipped question is unanswered; never treat it as consent or selection of a default. Do not ask about routine implementation choices or information you can inspect yourself.",
    risk: "read_only",
    idempotent: true,
    concurrency: "exclusive",
    resultMode: "deferred",
    annotations: {
      title: "Ask the user",
      readOnlyHint: true,
      destructiveHint: false,
      openWorldHint: false,
    },
    runtimeBinding: createToolRuntimeBinding({
      implementationId: "wanex.runtime.user-input",
      implementationRevision: "1",
    }),
    inputSchema: {
      type: "object",
      additionalProperties: false,
      required: ["questions"],
      properties: {
        questions: {
          type: "array",
          minItems: 1,
          maxItems: 3,
          items: {
            type: "object",
            additionalProperties: false,
            required: ["id", "question", "options"],
            properties: {
              id: { type: "string", pattern: "^[a-zA-Z0-9_-]{1,64}$" },
              question: { type: "string", minLength: 1, maxLength: 1000 },
              options: {
                type: "array",
                maxItems: 4,
                items: {
                  type: "object",
                  additionalProperties: false,
                  required: ["id", "label"],
                  properties: {
                    id: { type: "string", pattern: "^[a-zA-Z0-9_-]{1,64}$" },
                    label: { type: "string", minLength: 1, maxLength: 120 },
                    description: { type: "string", minLength: 1, maxLength: 240 },
                  },
                },
              },
            },
          },
        },
      },
    },
    presentCall(input: JsonValue) {
      return {
        summary: "Ask the user",
        action: "inspect",
        targets: parseUserInputQuestions(input).map((q) => questionPreview(q.question)),
      };
    },
    async invoke(invocation) {
      parseUserInputQuestions(invocation.input);
      return {
        outcome: "deferred",
        toolCallId: invocation.toolCallId,
        operation: { kind: "user_input" },
      };
    },
  };
}
