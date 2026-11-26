import { createSurface } from "./surface.js"
import type {
  CreateControllerOptions,
  Controller,
} from "./model.js"

export async function createController(
  options: CreateControllerOptions
): Promise<Controller> {
  const surface = await createSurface(options)

  return {
    readConversation: surface.readConversation,
    ...(surface.searchConversations === undefined ? {} : { searchConversations: surface.searchConversations }),
    ...(surface.readUsageSummary === undefined ? {} : { readUsageSummary: surface.readUsageSummary }),
    ...(surface.searchWorkspaceFiles === undefined ? {} : { searchWorkspaceFiles: surface.searchWorkspaceFiles }),
    composerPredictions: {
      async request(input) {
        const result = await options.client.requestComposerPrediction(input);
        if (!result.ok) throw new Error("Prediction unavailable");
        return result.value;
      },
      async cancel(input) { await options.client.cancelComposerPrediction(input); },
    },
    snapshot() {
      return surface.snapshot()
    },
    async refresh(homeOptions) {
      return await surface.refresh(homeOptions)
    },
    async reconcileEvents(reconcileOptions) {
      return await surface.reconcileEvents(reconcileOptions)
    },
    async dispatchAction(action, actionOptions) {
      return await surface.dispatchAction(action, actionOptions)
    }
  }
}
