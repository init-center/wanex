import { createContext, useContext } from "react";

export type CardProtocol = "a2ui" | "mcp-app" | "html-artifact";

export interface PopoutCardTarget {
  readonly protocol: CardProtocol;
  readonly sessionId: string;
  readonly resourceId: string;
  readonly sha256: string;
  readonly sizeBytes: number;
  readonly kind: string;
  readonly mediaType?: string;
  readonly title: string;
  readonly theme?: "light" | "dark" | "system";
  readonly palette?: string;
}

export interface CardInteractionContextValue {
  readonly activeSessionId?: string;
  readonly conversationBusy?: boolean;
  readonly submittedCardKeys?: ReadonlySet<string>;
  readonly submitCardMessage: (text: string, sessionId: string) => void | Promise<void>;
}

export interface PopoutCardContextValue {
  readonly openCardPopout: (target: PopoutCardTarget) => void | Promise<void>;
}

export const CardInteractionContext = createContext<CardInteractionContextValue | undefined>(undefined);
export const PopoutCardContext = createContext<PopoutCardContextValue | undefined>(undefined);

export function useCardInteraction(): CardInteractionContextValue | undefined {
  return useContext(CardInteractionContext);
}

export function usePopoutCard(): PopoutCardContextValue | undefined {
  return useContext(PopoutCardContext);
}
