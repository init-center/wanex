/** Replaced only by the desktop development builder; production has no dev server. */
export interface DesktopDevelopment {
  readonly userDataPath: string;
  readonly profileId: string;
  startRenderer(backendUrl: string): Promise<{ readonly url: string; close(): Promise<void> }>;
}

export const desktopDevelopment: DesktopDevelopment | undefined = undefined;
