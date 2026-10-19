import type { PluginInstalledVersionSummary } from "@wanex/assistant/plugin-management";
import type { TFunction } from "i18next";

export function runtimeLabel(install: PluginInstalledVersionSummary, t: TFunction<"settings">): string {
  if (install.runtimeState === "attention_required") return t("needsAttention");
  if (install.state === "removed") return t("removed");
  return t(install.runtimeState === "loaded" ? "loaded" : "inactive");
}

export function signatureLabel(
  status: PluginInstalledVersionSummary["signatureStatus"],
  t: TFunction<"settings">,
): string {
  if (status === "verified") return t("verifiedSignature");
  if (status === "invalid") return t("invalidSignature");
  return t("unknownSignature");
}

export function capabilitySummary(capabilities: readonly string[], t: TFunction<"settings">): string {
  if (capabilities.length === 0) return t("noCapabilities");
  const visible = capabilities.slice(0, 3).map((capability) => capabilityLabel(capability, t));
  return `${visible.join(" · ")}${capabilities.length > visible.length ? ` +${capabilities.length - visible.length}` : ""}`;
}

export function capabilityLabel(capability: string, t: TFunction<"settings">): string {
  const labels = {
    "resource.read": "capability.resourceRead",
    "resource.write": "capability.resourceWrite",
    "workspace.change.propose": "capability.workspaceChange",
    "delegation.graph.read": "capability.delegationRead",
    "delegation.graph.write": "capability.delegationWrite",
    "team.conversation.read": "capability.teamRead",
    "team.conversation.write": "capability.teamWrite",
    "channel.connect": "capability.channelConnect",
    "channel.receive": "capability.channelReceive",
    "channel.deliver": "capability.channelDeliver",
    "config.read": "capability.configRead",
    "config.write": "capability.configWrite",
    "network.fetch": "capability.networkFetch",
  } as const;
  return Object.hasOwn(labels, capability) ? t(labels[capability as keyof typeof labels]) : capability;
}

export function shortDigest(value: string): string {
  return `${value.slice(0, 10)}...${value.slice(-8)}`;
}

export function formatBytes(value: number, locale: string): string {
  const number = (amount: number, decimals: number): string => new Intl.NumberFormat(locale, { minimumFractionDigits: decimals, maximumFractionDigits: decimals }).format(amount);
  if (value < 1_024) return `${number(value, 0)} B`;
  if (value < 1_048_576) return `${number(value / 1_024, 1)} KB`;
  return `${number(value / 1_048_576, 1)} MB`;
}

export function formatExpiry(value: number, t: TFunction<"settings">): string {
  const remaining = Math.max(0, value - Date.now());
  const minutes = Math.max(1, Math.ceil(remaining / 60_000));
  return t("expiresIn", { count: minutes });
}
