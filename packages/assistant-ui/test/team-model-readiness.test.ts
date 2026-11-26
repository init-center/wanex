import { expect, it } from "vite-plus/test";
import type { Snapshot } from "../src/application/model.js";
import { teamModelIssue } from "../src/application/team/model-readiness.js";

function fixture({
  mode = "discussion",
  defaultId = "ready",
  explicit = undefined,
  credential = true,
}: {
  mode?: "discussion" | "coordinated";
  defaultId?: string | null;
  explicit?: string;
  credential?: boolean;
} = {}): Snapshot {
  return {
    team: {
      page: {
        conversation: { mode, coordinatorParticipantId: "lead" },
        participants: [
          {
            participantId: "lead",
            kind: "agent",
            state: "active",
            displayName: "Lead",
            assistant: { id: "a" },
          },
          {
            participantId: "review",
            kind: "agent",
            state: "active",
            displayName: "Reviewer",
            assistant: { id: "b" },
          },
          {
            participantId: "muted",
            kind: "agent",
            state: "muted",
            displayName: "Muted",
            assistant: { id: "missing" },
          },
        ],
        assistants: [
          { id: "a", ...(explicit ? { modelEndpointId: explicit } : {}) },
          { id: "b", modelEndpointId: "removed" },
        ],
      },
    },
    view: {
      settings: {
        profile: {
          ...(defaultId === null ? {} : { activeModelEndpointId: defaultId }),
          endpoints: [
            {
              id: "ready",
              protocol: { id: "openai-responses" },
              model: {
                operations: ["conversation"],
                inputModalities: ["text"],
                outputModalities: ["text"],
              },
              credentialConfigured: credential,
            },
          ],
        },
      },
    },
  } as unknown as Snapshot;
}
it("checks the selected recipient and ignores unrelated missing models and muted members", () => {
  expect(teamModelIssue(fixture(), ["lead"])).toBeUndefined();
  expect(teamModelIssue(fixture())).toEqual({ kind: "missingModel", names: "Reviewer" });
});
it("uses the coordinator for coordinated admission and permits an explicit model without a global default", () => {
  expect(
    teamModelIssue(fixture({ mode: "coordinated", defaultId: null, explicit: "ready" })),
  ).toBeUndefined();
  expect(teamModelIssue(fixture({ mode: "coordinated", defaultId: null }))).toEqual({
    kind: "missingDefault",
    names: "Lead",
  });
});
it("distinguishes missing credentials from a missing model and excludes non-conversation endpoints", () => {
  expect(teamModelIssue(fixture({ credential: false }), ["lead"])).toEqual({
    kind: "missingCredential",
    names: "Lead",
  });
  expect(teamModelIssue(fixture({ explicit: "removed" }), ["lead"])).toEqual({
    kind: "missingModel",
    names: "Lead",
  });
  const snapshot = fixture();
  (snapshot.view.settings.profile.endpoints[0]!.model.operations as string[]).splice(
    0,
    1,
    "image.generate",
  );
  expect(teamModelIssue(snapshot, ["lead"])?.kind).toBe("missingDefault");
});
