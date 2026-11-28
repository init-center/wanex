export { runPackagedAcceptance } from "./packaged.js";
export { resolveDesktopAcceptancePolicy } from "./environment.js";
export { DesktopAcceptanceRuntime } from "./runtime.js";
export { createWanexDesktopProofFailureReceipt } from "./embedded/proof-failure.js";
export { WANEX_DESKTOP_PLUGIN_PROOF_EXPECTED } from "./embedded/proof-contract.js";
export { desktopProofClientLanguages, prepareDesktopProofLanguage } from "./localization.js";
export {
  createDesktopExtensionProofComposition,
  createDesktopExtensionProofSelectionQueue,
} from "../extensions.js";

export interface DesktopProofEnvironment {
  readonly receiptPath?: string;
  readonly normalScreenshotPath?: string;
  readonly narrowScreenshotPath?: string;
  readonly userDataPath?: string;
  readonly profileId?: string;
  readonly providerBaseUrl?: string;
  readonly providerCredential?: string;
  readonly remoteServerUrl?: string;
  readonly remoteProfileId?: string;
  readonly remoteProfileName?: string;
  readonly step?: string;
  readonly extensionSelections?: string;
}

export function readDesktopProofEnvironment(env: NodeJS.ProcessEnv): DesktopProofEnvironment {
  return {
    ...(env.WANEX_DESKTOP_PROOF_RECEIPT === undefined ? {} : { receiptPath: env.WANEX_DESKTOP_PROOF_RECEIPT }),
    ...(env.WANEX_DESKTOP_PROOF_NORMAL_SCREENSHOT === undefined ? {} : { normalScreenshotPath: env.WANEX_DESKTOP_PROOF_NORMAL_SCREENSHOT }),
    ...(env.WANEX_DESKTOP_PROOF_NARROW_SCREENSHOT === undefined ? {} : { narrowScreenshotPath: env.WANEX_DESKTOP_PROOF_NARROW_SCREENSHOT }),
    ...(env.WANEX_DESKTOP_PROOF_USER_DATA === undefined ? {} : { userDataPath: env.WANEX_DESKTOP_PROOF_USER_DATA }),
    ...(env.WANEX_DESKTOP_PROOF_PROFILE_ID === undefined ? {} : { profileId: env.WANEX_DESKTOP_PROOF_PROFILE_ID }),
    ...(env.WANEX_DESKTOP_PROOF_PROVIDER_BASE_URL === undefined ? {} : { providerBaseUrl: env.WANEX_DESKTOP_PROOF_PROVIDER_BASE_URL }),
    ...(env.WANEX_DESKTOP_PROOF_PROVIDER_CREDENTIAL === undefined ? {} : { providerCredential: env.WANEX_DESKTOP_PROOF_PROVIDER_CREDENTIAL }),
    ...(env.WANEX_DESKTOP_PROOF_REMOTE_SERVER_URL === undefined ? {} : { remoteServerUrl: env.WANEX_DESKTOP_PROOF_REMOTE_SERVER_URL }),
    ...(env.WANEX_DESKTOP_PROOF_REMOTE_PROFILE_ID === undefined ? {} : { remoteProfileId: env.WANEX_DESKTOP_PROOF_REMOTE_PROFILE_ID }),
    ...(env.WANEX_DESKTOP_PROOF_REMOTE_PROFILE_NAME === undefined ? {} : { remoteProfileName: env.WANEX_DESKTOP_PROOF_REMOTE_PROFILE_NAME }),
    ...(env.WANEX_DESKTOP_PROOF_STEP === undefined ? {} : { step: env.WANEX_DESKTOP_PROOF_STEP }),
    ...(env.WANEX_DESKTOP_PROOF_EXTENSION_SELECTIONS === undefined ? {} : { extensionSelections: env.WANEX_DESKTOP_PROOF_EXTENSION_SELECTIONS }),
  };
}
