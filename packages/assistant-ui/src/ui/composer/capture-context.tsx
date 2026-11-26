import { createContext, useContext } from "react";

export type ScreenCaptureAttemptResult =
  | { readonly kind: "captured"; readonly file: File }
  | { readonly kind: "cancelled" }
  | { readonly kind: "permission_denied"; readonly message: string }
  | { readonly kind: "failed"; readonly message: string };

export interface ScreenCaptureContextValue {
  readonly captureScreenRegion: () => Promise<ScreenCaptureAttemptResult>;
  readonly openScreenPermissionSettings?: () => Promise<void>;
}

export const ScreenCaptureContext = createContext<ScreenCaptureContextValue | undefined>(undefined);

export function useScreenCapture(): ScreenCaptureContextValue | undefined {
  return useContext(ScreenCaptureContext);
}
