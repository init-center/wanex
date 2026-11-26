import type {
  MobileAccessState,
  MobilePairingChallenge,
} from "@wanex/assistant-host";

export type {
  MobileAccessState,
  MobileLanAddress,
  MobilePairedDeviceView,
  MobilePairingChallenge,
} from "@wanex/assistant-host";

export const DESKTOP_MOBILE_IPC = {
  readState: "wanex.desktop.mobile.readState",
  setEnabled: "wanex.desktop.mobile.setEnabled",
  createPairing: "wanex.desktop.mobile.createPairing",
  revokeDevice: "wanex.desktop.mobile.revokeDevice",
  changedEvent: "wanex.desktop.mobile.changed",
} as const;

export interface DesktopMobileAccessRendererBridge {
  readState(): Promise<MobileAccessState>;
  setEnabled(enabled: boolean): Promise<MobileAccessState>;
  createPairing(hostAddress?: string): Promise<MobilePairingChallenge>;
  revokeDevice(deviceId: string): Promise<MobileAccessState>;
  subscribeChanged(listener: (state: MobileAccessState) => void): () => void;
}

export function isMobileAccessState(value: unknown): value is MobileAccessState {
  if (typeof value !== "object" || value === null || Array.isArray(value)) return false;
  const candidate = value as Record<string, unknown>;
  if (
    typeof candidate.enabled !== "boolean" ||
    typeof candidate.running !== "boolean" ||
    !Array.isArray(candidate.lanAddresses) ||
    !Array.isArray(candidate.urls) ||
    !Array.isArray(candidate.devices)
  ) {
    return false;
  }
  if (candidate.port !== undefined && typeof candidate.port !== "number") return false;
  if (candidate.error !== undefined && typeof candidate.error !== "string") return false;
  return (
    candidate.lanAddresses.every(
      (item) =>
        typeof item === "object" &&
        item !== null &&
        typeof (item as Record<string, unknown>).interfaceName === "string" &&
        typeof (item as Record<string, unknown>).address === "string",
    ) &&
    candidate.urls.every((item) => typeof item === "string") &&
    candidate.devices.every(
      (item) =>
        typeof item === "object" &&
        item !== null &&
        typeof (item as Record<string, unknown>).deviceId === "string" &&
        typeof (item as Record<string, unknown>).name === "string" &&
        typeof (item as Record<string, unknown>).createdAt === "number" &&
        typeof (item as Record<string, unknown>).lastSeenAt === "number",
    )
  );
}

export function isMobilePairingChallenge(value: unknown): value is MobilePairingChallenge {
  if (typeof value !== "object" || value === null || Array.isArray(value)) return false;
  const candidate = value as Record<string, unknown>;
  return (
    typeof candidate.challengeId === "string" &&
    typeof candidate.code === "string" &&
    typeof candidate.pairUrl === "string" &&
    typeof candidate.originUrl === "string" &&
    typeof candidate.expiresAt === "number"
  );
}
