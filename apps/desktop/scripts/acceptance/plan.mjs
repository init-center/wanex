export function parseDesktopProofOptions(args) {
  let suite = "integration", interactive = false;
  for (let index = 0; index < args.length; index++) {
    const arg = args[index];
    if (arg === "--") continue;
    if (arg === "--interactive") { interactive = true; continue; }
    if (arg === "--suite" && ["integration", "native", "performance"].includes(args[index + 1])) { suite = args[++index]; continue; }
    throw new Error(`unknown Desktop proof argument: ${arg}`);
  }
  if (suite !== "integration" && !interactive) throw new Error("Native and performance acceptance require explicit --interactive mode");
  return { suite, interactive, sampleCount: suite === "performance" ? 5 : 1 };
}

export function acceptanceEnvironment(inherited, { userDataPath, suite = "integration", interactive = false } = {}) {
  if (!userDataPath) throw new Error("Acceptance requires an isolated profile");
  const env = { ...inherited };
  for (const key of Object.keys(env)) if (key.startsWith("WANEX_DESKTOP_ACCEPTANCE_")) delete env[key];
  return { ...env, WANEX_DESKTOP_ACCEPTANCE_MODE: interactive ? "interactive" : "background", WANEX_DESKTOP_ACCEPTANCE_SUITE: suite };
}
