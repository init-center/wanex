import { expect, it } from "vite-plus/test";
import type { Snapshot } from "../src/application/model.js";
import { assistantComposerSnapshot } from "../src/ui/composer/assistant-model.js";

const assistant = {
  id: "asst_reviewer",
  revision: 1,
  name: "Reviewer",
  description: "",
  archived: false,
  updatedAt: 1,
  modelEndpointId: "review",
  reasoningOptionId: "high",
};
function snapshot(): Snapshot {
  const endpoint = (id: string) => ({
    id,
    active: id === "general",
    credentialConfigured: true,
    protocol: { id: "openai-chat-completions" },
    connection: { id, providerId: "custom" },
    model: {
      id,
      operations: ["conversation"],
      inputModalities: id === "review" ? ["text", "image"] : ["text"],
      outputModalities: ["text"],
      features: [],
      reasoning: {
        kind: "openai-effort",
        options: [
          { id: "low", value: "low" },
          { id: "high", value: "high" },
        ],
      },
      catalog: { source: "custom", catalogId: "fixture", revision: "1" },
    },
  });
  return {
    descriptor: { ok: true, value: { commands: [{ command: "prepareConversationAttachment" }] } },
    modelEndpoints: {
      ok: true,
      value: { activeEndpointId: "general", endpoints: [endpoint("general"), endpoint("review")] },
    },
    home: { ok: true, value: { providerReadiness: { activeEndpointId: "general", canRun: true } } },
    status: {
      ok: true,
      value: { state: { preferences: { theme: "light", density: "comfortable" } } },
    },
    settings: {
      ok: true,
      value: {
        profile: { activeModelEndpointId: "general" },
        renderer: { preferences: {} },
        privacy: {},
        integration: {},
      },
    },
    pluginManagement: { ok: false, error: { message: "Unavailable" } },
    scheduleList: { ok: false, error: { message: "Unavailable" } },
    conversation: { canSubmit: true, canQueueFollowUp: false, canSteer: false },
    view: {
      conversationAttachmentCanUpload: false,
      conversationAttachmentAccept: "",
      conversationImagesDescribedBy: "old-model",
      conversationImagesDescribedByMessage: "anotherModel",
    },
  } as unknown as Snapshot;
}
it("projects the selected assistant model and attachments without changing the canonical default", () => {
  const source = snapshot();
  const before = JSON.stringify(source);
  const projected = assistantComposerSnapshot(source, { assistant });
  expect(projected.view.settings.profile.activeModelEndpointId).toBe("review");
  expect(
    projected.view.settings.profile.endpoints.find((endpoint) => endpoint.id === "review")
      ?.reasoningOptionId,
  ).toBe("high");
  expect(projected.view.conversationAttachmentCanUpload).toBe(true);
  expect(projected.view.conversationAttachmentAccept).toBe("image/*");
  expect(projected.view.conversationImagesDescribedBy).toBeUndefined();
  expect(JSON.stringify(source)).toBe(before);
  expect(assistantComposerSnapshot(source, { assistant: null })).toBe(source);
});
it("shows explicit model and reasoning overrides, null default and missing-model blocking", () => {
  const source = snapshot();
  const selected = assistantComposerSnapshot(source, {
    assistant,
    overrides: { modelEndpointId: "general", reasoningOptionId: "low" },
  });
  expect(selected.view.settings.profile.activeModelEndpointId).toBe("general");
  expect(
    selected.view.settings.profile.endpoints.find((endpoint) => endpoint.id === "general")
      ?.reasoningOptionId,
  ).toBe("low");
  expect(selected.view.conversationAttachmentCanUpload).toBe(false);
  const reset = assistantComposerSnapshot(source, {
    assistant,
    overrides: { reasoningOptionId: null },
  });
  expect(
    reset.view.settings.profile.endpoints.find((endpoint) => endpoint.id === "review")
      ?.reasoningOptionId,
  ).toBeUndefined();
  const unavailable = assistantComposerSnapshot(source, {
    assistant,
    overrides: { modelEndpointId: "missing" },
  });
  expect(unavailable.view.conversationCanSubmit).toBe(false);
  expect(unavailable.view.providerRunGate.canRun).toBe(false);
});

it("enables document attachments across text-only models when documentsExtracted is true", () => {
  const base = snapshot();
  const withDocs = {
    ...base,
    home: {
      ok: true,
      value: {
        providerReadiness: {
          activeEndpointId: "general",
          canRun: true,
          documentsExtracted: true,
        },
      },
    },
  } as unknown as Snapshot;
  const projected = assistantComposerSnapshot(withDocs, {
    assistant,
    overrides: { modelEndpointId: "general" },
  });
  expect(projected.view.conversationAttachmentCanUpload).toBe(true);
  expect(projected.view.conversationAttachmentAccept).toContain(".pdf");
  expect(projected.view.conversationAttachmentAccept).toContain(".docx");
  expect(projected.view.conversationAttachmentAccept).toContain(".md");
  expect(projected.view.conversationAttachmentAccept).not.toContain("video/*");
  expect(projected.view.conversationAttachmentAccept).not.toContain("image/*");
});
