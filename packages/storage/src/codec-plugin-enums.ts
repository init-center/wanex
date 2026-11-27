import type {
  PluginCapability,
  PluginInstallState,
  PluginManifestState,
} from "@wanex/protocol";
import { expectArray, expectOneOf } from "./codec-common.js";

export const expectPluginManifestState = (value: unknown): PluginManifestState =>
  expectOneOf(value, "plugin_manifest.state", "plugin manifest state", ["registered", "disabled"]);

export const expectPluginInstallState = (value: unknown): PluginInstallState =>
  expectOneOf(value, "plugin_install.state", "plugin install state", ["installed", "disabled", "removed"]);

export const expectPluginCapability = (value: unknown): PluginCapability =>
  expectOneOf(value, "plugin capability", "plugin capability", [
    "resource.read", "resource.write", "workspace.change.propose",
    "delegation.graph.read", "delegation.graph.write",
    "team.conversation.read", "team.conversation.write",
    "channel.connect", "channel.receive", "channel.deliver",
    "config.read", "config.write", "network.fetch",
  ]);

export function expectPluginCapabilities(value: unknown): readonly PluginCapability[] {
  return expectArray(value, "plugin_manifest.capabilities").map((capability, index) => {
    try {
      return expectPluginCapability(capability);
    } catch (error) {
      throw new Error(`plugin capability ${index}: ${(error as Error).message}`);
    }
  });
}
