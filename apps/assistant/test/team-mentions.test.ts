import { expect, it } from "vite-plus/test";
import { normalizeTeamMentions, readTeamMentions } from "../src/team/mentions.js";
import { parseSurfaceSubmitTeamRoundRequest } from "../src/surface/input/team.js";

const text = "  @Ada @Ada";
const items = [
  { start: 2, end: 6, participantId: "first", displayName: "Ada" },
  { start: 7, end: 11, participantId: "second", displayName: "Ada" },
];

it("preserves exact UTF-16 offsets and duplicate-name identities at the Surface boundary", () => {
  const request = parseSurfaceSubmitTeamRoundRequest({ conversationId: "group", text, mentions: items, targetParticipantIds: ["first", "second"], idempotencyKey: "request" });
  expect(request.text).toBe(text);
  expect(request.mentions).toEqual(items);
  expect(normalizeTeamMentions("🌙 @Ada", [{ ...items[0], start: 3, end: 7 }])).toHaveLength(1);
});

it.each([
  [{ ...items[0], start: 1 }],
  [...items, items[0]],
  [{ ...items[0], end: 999 }],
  [{ ...items[0], start: NaN }],
  [{ ...items[0], participantId: "../other" }],
  [{ ...items[0], displayName: "Wrong" }],
  [{ ...items[0], authority: "extra" }],
].map(value => [value]))("rejects corrupt or forged mention evidence: %j", (value) => {
  expect(() => normalizeTeamMentions(text, value)).toThrow();
});

it("projects only valid versioned metadata and never guesses names from current membership", () => {
  expect(readTeamMentions(text, { assistantMentions: { version: 1, items } })).toEqual(items);
  expect(readTeamMentions(text, { assistantMentions: { version: 2, items } })).toEqual([]);
  expect(readTeamMentions(text, { assistantMentions: { version: 1, items: [{ ...items[0], end: 7 }] } })).toEqual([]);
});
