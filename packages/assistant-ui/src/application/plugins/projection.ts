import type {
  PluginManagementActionOutput,
  PluginSettingsViewModel,
  Snapshot,
} from "../model.js";
import type { DispatchedAction } from "../actions/dispatch.js";

export function projectPluginSettings(
  result: Snapshot["pluginManagement"],
): PluginSettingsViewModel {
  if (!result.ok) {
    return {
      state: "failed",
      installs: [],
      message: result.error.message,
    };
  }
  if (result.value.kind === "assistant.plugin-management.unavailable") {
    return {
      state: "unavailable",
      installs: [],
      message: result.value.message,
    };
  }
  return {
    state: "ready",
    revision: result.value.revision,
    installs: result.value.installs,
  };
}

export function projectPluginManagementActionOutput(
  dispatched: DispatchedAction,
): PluginManagementActionOutput | undefined {
  if (!dispatched.envelope.ok) return undefined;
  switch (dispatched.action) {
    case "read-plugin-management":
      return {
        kind: "web.plugin-management-action",
        action: dispatched.action,
        result: dispatched.envelope.value,
      };
    case "request-local-plugin-review":
      return {
        kind: "web.plugin-management-action",
        action: dispatched.action,
        result: dispatched.envelope.value,
      };
    case "cancel-local-plugin-review":
      return {
        kind: "web.plugin-management-action",
        action: dispatched.action,
        result: dispatched.envelope.value,
      };
    case "approve-local-plugin-review":
    case "set-plugin-install-state":
    case "retry-plugin-refresh":
      return {
        kind: "web.plugin-management-action",
        action: dispatched.action,
        result: dispatched.envelope.value,
      };
    default:
      return undefined;
  }
}

export function pluginManagementRejectionMessage(
  output: PluginManagementActionOutput | undefined,
): string | undefined {
  return output?.result.kind === "plugin.management.rejected"
    ? output.result.message
    : undefined;
}
