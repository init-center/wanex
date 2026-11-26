import { resolveWanexAppModelPurpose } from "@wanex/app/provider-mutation";
import type { TeamParticipantRecord } from "@wanex/protocol";
import type { CoreStore } from "@wanex/storage";
import { consumeAccountedTextProviderStream, providerFromModelEndpoint } from "@wanex/runtime/provider";
import type { SecretResolverPort } from "@wanex/runtime/secrets";

export type DiscussionPlan =
  | { readonly style: "sequential" | "independent" | "roster" }
  | { readonly style: "ordered"; readonly participantIds: readonly string[] };

const policy = [
  "Classify how the user wants this group message answered. Do not answer their question.",
  "Return JSON only. Default to {\"style\":\"sequential\"}. If the user specifically asks for independent opinions, return {\"style\":\"independent\"}.",
  'If asked to count off or speak in roster order without naming a different sequence, return {"style":"roster"}.',
  "If the user clearly assigns an order with uniquely identified members, return {\"style\":\"ordered\",\"members\":[1,2]} using the supplied numeric member indices in the requested order.",
  "Never infer ordering from the appearance of multiple names alone. Never return a member who is not in the list.",
].join(" ");

export function createDiscussionIntent(storage: CoreStore, secrets: SecretResolverPort) {
  return async (text: string, members: readonly TeamParticipantRecord[], messageId: string): Promise<DiscussionPlan> => {
    const fallback = { style: "sequential" } as const;
    if (Buffer.byteLength(text, "utf8") > 8_192) return fallback;
    const signal = AbortSignal.timeout(3_500);
    try {
      const endpoint = await resolveWanexAppModelPurpose({ storage, purpose: "lightweight" })
        ?? await resolveWanexAppModelPurpose({ storage, purpose: "default" });
      if (!endpoint) return fallback;
      const { reasoningOptionId: _selected, ...base } = endpoint;
      const low = endpoint.model.reasoning?.options.find(option => option.value === "none")
        ?? endpoint.model.reasoning?.options.find(option => option.value === "low" || option.value === "minimal");
      const provider = await providerFromModelEndpoint(
        { ...base, ...(low === undefined ? {} : { reasoningOptionId: low.id }) },
        secrets,
      );
      signal.throwIfAborted();
      let bytes = 0;
      const result = await consumeAccountedTextProviderStream({
        provider,
        accounting: { store: storage, scope: { messageId }, operationId: messageId, purpose: "team_discussion_intent" },
        request: {
          messages: [
            { role: "system", content: [{ type: "text", id: "discussion_policy", text: policy }] },
            { role: "user", content: [{ type: "text", id: "discussion_input", text: JSON.stringify({
              message: text,
              members: members.map(({ displayName }, index) => ({ index: index + 1, name: displayName })),
            }) }] },
          ],
          outputModalities: ["text"], signal,
          maxOutputTokens: Math.min(256, endpoint.model.limits?.maxOutputTokens ?? 256),
        },
        checkpoint: async event => {
          bytes += Buffer.byteLength(JSON.stringify(event), "utf8");
          if (bytes > 16_384 || event.type === "tool_call_delta") throw new Error("Invalid discussion classification stream");
        },
      });
      if (result.finish.reason !== "stop" || result.parts.some(part => part.type !== "text" && part.type !== "reasoning"))
        return fallback;
      return parseDiscussionPlan(result.parts.flatMap(part => part.type === "text" ? [part.text] : []).join(""), members, text)
        ?? fallback;
    } catch {
      return fallback;
    }
  };
}

function parseDiscussionPlan(text: string, available: readonly TeamParticipantRecord[], request: string): DiscussionPlan | undefined {
  const value: unknown = JSON.parse(text);
  if (value === null || typeof value !== "object" || !("style" in value)) return;
  if ((value.style === "sequential" || value.style === "independent" || value.style === "roster") && Object.keys(value).length === 1)
    return { style: value.style };
  if (value.style !== "ordered" || Object.keys(value).length !== 2 ||
      !("members" in value) || !Array.isArray(value.members) ||
      value.members.length < 2 || value.members.length > available.length ||
      new Set(value.members).size !== value.members.length) return;
  const targets = value.members.map(index => Number.isSafeInteger(index) ? available[index - 1] : undefined);
  if (!targets.every(member => member !== undefined &&
      available.filter(candidate => candidate.displayName === member.displayName).length === 1)) return;
  // A generated index list cannot silently select or reorder unnamed members.
  const named = request.normalize("NFKC").toLowerCase();
  if (targets.some(member => !member!.displayName || !named.includes(member!.displayName.normalize("NFKC").toLowerCase())))
    return { style: "roster" };
  return { style: "ordered", participantIds: targets.map(member => member!.id) };
}
