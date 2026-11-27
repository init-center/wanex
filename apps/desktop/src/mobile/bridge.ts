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
