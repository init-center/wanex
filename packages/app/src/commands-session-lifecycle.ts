import { projectWanexAppSessionRow } from "./read-model.js"
import type { WanexAppCommandContext } from "./command-context.js"
import type { WanexAppSessionLifecycleCommands } from "./types-session-lifecycle.js"

export function createWanexAppSessionLifecycleCommands(
  context: WanexAppCommandContext
): WanexAppSessionLifecycleCommands {
  return {
    async readSession(request) {
      context.assertActive()
      const session = await context.runtime.storage.getSession(request.sessionId)
      return session === null
        ? {
            kind: "wanex-app.session.missing",
            sessionId: request.sessionId
          }
        : {
            kind: "wanex-app.session.found",
            session: projectWanexAppSessionRow(session)
          }
    },
    async searchSessions(request) {
      context.assertActive()
      return await context.runtime.storage.searchSessions(request)
    },
    async readUsageSummary(request) {
      context.assertActive()
      return await context.runtime.storage.readUsageSummary(request)
    },
    async renameSession(request) {
      context.assertActive()
      return projectWanexAppSessionRow(
        await context.runtime.storage.renameSession(request)
      )
    },
    async archiveSession(request) {
      context.assertActive()
      return projectWanexAppSessionRow(
        await context.runtime.storage.archiveSession(request)
      )
    },
    async deleteArchivedSession(request) {
      context.assertActive()
      await context.runtime.storage.deleteArchivedSession(request)
      return { kind: "wanex-app.session.deleted", sessionId: request.sessionId }
    },
    async restoreSession(request) {
      context.assertActive()
      return projectWanexAppSessionRow(
        await context.runtime.storage.restoreSession(request)
      )
    },
    async forkSession(request) {
      context.assertActive()
      const receipt = await context.runtime.storage.forkSession(request)
      return {
        kind: "wanex-app.session.forked",
        session: projectWanexAppSessionRow(receipt.session),
        fork: receipt.fork,
        copiedMessageCount: receipt.copiedMessageCount,
        repeated: receipt.repeated
      }
    }
  }
}
