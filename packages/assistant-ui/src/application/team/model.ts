import type { AssistantAvatarId } from "@wanex/assistant/assistants";
import type { ConversationViewModel } from "../model/view.js";
import type {
  TeamAvailability,
  TeamConversationPageReadModel,
  TeamConversationSummary,
} from "@wanex/assistant/surface";

export type TeamViewState = "unavailable" | "no-selection" | "missing" | "ready" | "failed";

export interface TeamViewModel {
  readonly historyExpanded?: true;
  readonly work?: readonly {
    readonly participantId: string;
    readonly displayName?: string;
    readonly avatarId?: AssistantAvatarId;
    readonly sourceMessageId: string;
    readonly replyMessageId?: string;
    readonly turnId: string;
    readonly memoryCount?: number;
    readonly conversation: ConversationViewModel;
  }[];
  readonly kind: "web.team";
  readonly state: TeamViewState;
  readonly conversations: readonly TeamConversationSummary[];
  readonly availability?: TeamAvailability;
  readonly conversationId?: string;
  readonly page?: TeamConversationPageReadModel;
  readonly message?: string;
  readonly messageCode?: "missing" | "responseMismatch" | "invalidResponse";
}
