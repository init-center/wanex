import { expect, it } from "vite-plus/test";
import {
  ASSISTANT_AVATAR_IDS,
  assistantAvatarId,
  isAssistantSummary,
  DEFAULT_ASSISTANT_TOOL_PREFERENCES,
  parseAssistantDefinition,
} from "../src/assistants.js";
const definition = {
  name: "Reviewer",
  description: "",
  identity: "",
  workingRules: "",
  access: "workspace",
};
it("accepts only bundled appearance IDs, with stable identity defaults independent of other fields", () => {
  for (const avatarId of ASSISTANT_AVATAR_IDS) {
    expect(parseAssistantDefinition({ ...definition, avatarId }).avatarId).toBe(avatarId);
    expect(assistantAvatarId("asst_reviewer", avatarId)).toBe(avatarId);
  }
  for (const avatarId of [null, "", "../pearl", "https://example.com/a.svg", {}, "PEARL"]) {
    expect(() => parseAssistantDefinition({ ...definition, avatarId })).toThrow(/avatar/);
    expect(
      isAssistantSummary({
        id: "asst_reviewer",
        revision: 1,
        name: "Reviewer",
        description: "",
        archived: false,
        updatedAt: 0,
        avatarId,
      }),
    ).toBe(false);
  }
  expect(parseAssistantDefinition(definition).avatarId).toBeUndefined();
  const first = assistantAvatarId("asst_reviewer");
  expect(ASSISTANT_AVATAR_IDS).toContain(first);
  expect(assistantAvatarId("asst_reviewer")).toBe(first);
});
it("defaults omitted preferences and rejects incomplete or malformed explicit preferences", () => {
  expect(parseAssistantDefinition(definition).toolPreferences).toEqual(
    DEFAULT_ASSISTANT_TOOL_PREFERENCES,
  );
  for (const toolPreferences of [
    {},
    { workspaceRead: true },
    { ...DEFAULT_ASSISTANT_TOOL_PREFERENCES, delegation: "yes" },
    { ...DEFAULT_ASSISTANT_TOOL_PREFERENCES, extra: true },
  ]) {
    expect(() => parseAssistantDefinition({ ...definition, toolPreferences })).toThrow();
  }
  expect(
    parseAssistantDefinition({
      ...definition,
      toolPreferences: {
        workspaceRead: false,
        workspaceWrite: true,
        workspaceExecute: false,
        delegation: true,
      },
    }).toolPreferences,
  ).toEqual({
    workspaceRead: false,
    workspaceWrite: true,
    workspaceExecute: false,
    delegation: true,
  });
});
