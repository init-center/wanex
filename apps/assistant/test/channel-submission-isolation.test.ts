import { describe, expect, it, vi } from "vite-plus/test";
import type { ResourceRecord, UserMessageInputPart } from "@wanex/protocol";
import type { BackendShell } from "@wanex/assistant/backend";
import { submitConversationOperation } from "../src/conversation/operation.js";
import { createState, createStateCoordinator } from "../src/state/assistant.js";

describe("Phase 2076: isolated background submission with attachmentResourceIds, createNewSession, and preserveSelection", () => {
  it("attaches explicit ingested resources into a fresh session without touching Desktop selection, reserved folder session, or UI draft attachments", async () => {
    const ingestedImage: ResourceRecord = {
      id: "res_im_photo_1",
      logicalPath: "resources/image/photo.png",
      kind: "image",
      origin: "user_upload",
      state: "available",
      mediaType: "image/png",
      label: "photo.png",
      sizeBytes: 128,
      sha256: "b".repeat(64),
      createdAt: 1,
      updatedAt: 1,
    };

    const initialState = createState(
      {
        ui: {
          selection: { kind: "session", sessionId: "desktop-active-session" },
          layout: "single",
          mode: "chat",
          preferences: { theme: "system", density: "comfortable" },
        },
        trackedConversationOperations: {},
        conversationAttachmentDrafts: {
          __new__: [
            {
              kind: "assistant.attachment",
              resourceId: "desktop-draft-res",
              resourceKind: "document",
              previewKind: "document",
              state: "available",
              sizeBytes: 64,
              sha256: "c".repeat(64),
              label: "draft.txt",
              addedAt: 1,
            },
          ],
        },
      },
      undefined,
    );
    initialState.newConversationSessionId = "desktop-reserved-folder-session";

    const coordinator = createStateCoordinator({
      state: initialState,
      store: { load: async () => ({ found: false }), save: async () => {} },
    });

    const submittedPayloads: Array<{
      readonly sessionId?: string;
      readonly content: readonly UserMessageInputPart[];
    }> = [];

    const backend = {
      commands: {
        readResource: vi.fn(async ({ resourceId }: { readonly resourceId: string }) =>
          resourceId === ingestedImage.id ? ingestedImage : null,
        ),
        listModelEndpoints: vi.fn(async () => ({
          activeEndpointId: "ep-vision",
          endpoints: [
            {
              id: "ep-vision",
              active: true,
              credentialConfigured: true,
              connection: { id: "conn-1", providerId: "openai" },
              protocol: { id: "openai" },
              model: {
                id: "gpt-4o",
                operations: ["conversation"],
                inputModalities: ["text", "image", "document"],
                outputModalities: ["text"],
                features: [],
                catalog: { source: "static", revision: "1" },
              },
            },
          ],
        })),
        submitConversationOperation: vi.fn(
          async (input: {
            readonly sessionId?: string;
            readonly content: readonly UserMessageInputPart[];
          }) => {
            submittedPayloads.push({
              ...(input.sessionId === undefined ? {} : { sessionId: input.sessionId }),
              content: input.content,
            });
            return {
              sessionId: input.sessionId ?? "fresh-im-session-1",
              inputId: "inp-1",
              turnId: "turn-1",
              jobId: "job-1",
            };
          },
        ),
        readConversationOperation: vi.fn(async (ref: {
          readonly sessionId: string;
          readonly inputId: string;
          readonly turnId: string;
          readonly jobId: string;
        }) => ({
          kind: "found" as const,
          reference: ref,
          operation: {
            state: "succeeded" as const,
            createdAt: 1,
            updatedAt: 2,
            finishedAt: 2,
            transcript: { rows: [], totalRows: 0, truncated: false },
          },
        })),
      },
    } as unknown as BackendShell;

    const result = await submitConversationOperation({
      backend,
      state: coordinator,
      input: {
        text: "请分析这张图片",
        attachmentResourceIds: [ingestedImage.id],
        createNewSession: true,
        preserveSelection: true,
        principalId: "channel:ch-tg-1:4242",
        idempotencyKey: "im-turn-1",
      },
    });

    expect(result.kind).toBe("assistant.conversation-operation.found");
    if (result.kind === "assistant.conversation-operation.found") {
      expect(result.operation.sessionId).toBe("fresh-im-session-1");
    }

    // Never hijacked Desktop's active session or reserved folder draft session
    expect(submittedPayloads).toHaveLength(1);
    expect(submittedPayloads[0]!.sessionId).toBeUndefined();
    expect(submittedPayloads[0]!.content).toEqual([
      { type: "text", text: "请分析这张图片" },
      { type: "resource", resourceId: ingestedImage.id },
    ]);

    // Desktop active selection, reserved folder session, and draft attachment tray stay untouched
    expect(coordinator.state.selection).toEqual({
      kind: "session",
      sessionId: "desktop-active-session",
    });
    expect(coordinator.state.newConversationSessionId).toBe("desktop-reserved-folder-session");
    expect(coordinator.state.conversationAttachmentDrafts.__new__).toHaveLength(1);
    expect(coordinator.state.conversationAttachmentDrafts.__new__![0]!.resourceId).toBe(
      "desktop-draft-res",
    );
  });
});
