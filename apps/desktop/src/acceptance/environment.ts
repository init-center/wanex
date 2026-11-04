import { isAbsolute, parse, resolve } from "node:path";

export interface DesktopAcceptancePolicy {
  readonly mode: "background" | "interactive";
  readonly suite: "integration" | "native" | "performance";
  readonly userDataPath: string;
}

/** Only explicitly isolated automation profiles may change desktop presentation. */
export function resolveDesktopAcceptancePolicy(env: NodeJS.ProcessEnv): DesktopAcceptancePolicy | undefined {
  const profile = env.WANEX_DESKTOP_PROOF_USER_DATA;
  const requested = env.WANEX_DESKTOP_ACCEPTANCE_MODE;
  if (profile === undefined && requested === undefined) return undefined;
  if (profile === undefined || !isAbsolute(profile) || resolve(profile) === parse(resolve(profile)).root) {
    throw new Error("Desktop acceptance requires an isolated absolute user-data directory");
  }
  const mode = requested ?? "background";
  const suite = env.WANEX_DESKTOP_ACCEPTANCE_SUITE ?? "integration";
  if (mode !== "background" && mode !== "interactive") throw new Error("Invalid Desktop acceptance mode");
  if (suite !== "integration" && suite !== "native" && suite !== "performance") throw new Error("Invalid Desktop acceptance suite");
  if (suite !== "integration" && mode !== "interactive") throw new Error("Native and performance acceptance require explicit --interactive mode");
  return { mode, suite, userDataPath: resolve(profile) };
}
