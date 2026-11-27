import type {
  DesktopServerProfile,
  SaveDesktopServerProfileInput,
} from "./profile.js";

export const DESKTOP_SERVER_IPC = Object.freeze({
  listProfiles: "wanex.desktop.server.list-profiles",
  saveProfile: "wanex.desktop.server.save-profile",
  removeProfile: "wanex.desktop.server.remove-profile",
});

export interface DesktopServerRendererBridge {
  listProfiles(): Promise<readonly DesktopServerProfile[]>;
  saveProfile(input: SaveDesktopServerProfileInput): Promise<DesktopServerProfile>;
  removeProfile(profileId: string): Promise<void>;
}
