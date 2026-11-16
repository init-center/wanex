import type { Snapshot } from "@wanex/assistant-ui";

/** Same-Client reading preview. The navigation owner blocks actions until readback. */
export function navigationPreview(cached: Snapshot, current: Snapshot | undefined): Snapshot {
  // Only canonical readback may schedule optional details. A cached core snapshot
  // can still be pending enrichment, but its preview must not start a second read.
  const preview = cached.conversation.detailsPending
    ? { ...cached, conversation: { ...cached.conversation, detailsPending: false } }
    : cached;
  if (current === undefined) return preview;
  const { palette: _palette, motion: _motion, ...cachedView } = cached.view;
  const sessionId = cached.view.selection?.kind === "team" ? undefined : cached.conversation.sessionId;
  return {
    ...preview,
    descriptor: current.descriptor,
    settings: current.settings,
    modelEndpoints: current.modelEndpoints,
    commandCatalog: current.commandCatalog,
    pluginManagement: current.pluginManagement,
    scheduleList: current.scheduleList,
    status: cached.status?.ok && current.status?.ok ? {
      ...cached.status,
      value: { ...cached.status.value, state: { ...cached.status.value.state, preferences: current.status.value.state.preferences } },
    } : cached.status,
    view: {
      ...cachedView,
      theme: current.view.theme, density: current.view.density,
      ...(current.view.palette === undefined ? {} : { palette: current.view.palette }),
      ...(current.view.motion === undefined ? {} : { motion: current.view.motion }),
      settings: current.view.settings,
      recentSessions: current.view.recentSessions.map(row => ({ ...row, selected: row.sessionId === sessionId })),
      archivedSessions: current.view.archivedSessions.map(row => ({ ...row, selected: row.sessionId === sessionId })),
    },
  };
}
