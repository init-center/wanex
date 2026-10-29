import { isAbsolute, relative, resolve, sep } from "node:path";
import { createStorageTestStore } from "../packages/storage/src/testing.js";
import { createStoredAssistantLibrary } from "../apps/assistant-host/src/assistants/store.js";

const [storeDir, serviceBin, thirdName] = process.argv.slice(2);
const root = resolve(import.meta.dirname, "..");
const proofParent = resolve(root, "../..");
const scoped = storeDir ? relative(proofParent, storeDir).split(sep) : [];
if (!storeDir || !isAbsolute(storeDir) || scoped.length !== 3 ||
  !scoped[0]?.startsWith(".wanex-tui-proof-") || scoped[1] !== "installed-tui" || scoped[2] !== ".proof-pty-store" ||
  !serviceBin || !isAbsolute(serviceBin) || !thirdName)
  throw new Error("Assistant fixture requires an isolated installed TUI proof store");

const storage = createStorageTestStore({
  kind: "local-system-service",
  mode: "persistent",
  storeDir,
  serviceBin,
});
try {
  const before = await storage.listSessions({});
  const library = createStoredAssistantLibrary(storage);
  for (const [id, name] of [
    ["asst_installed_a", "Installed coordinator"],
    ["asst_installed_b", "Installed reviewer"],
    ["asst_installed_c", thirdName],
  ] as const) {
    const result = await library.save({
      id,
      expectedRevision: null,
      archived: false,
      definition: { name, description: "", identity: "", workingRules: "", access: "read_only" },
    });
    if (result.kind !== "assistant.saved") throw new Error("Assistant fixture conflicted");
  }
  if (JSON.stringify(before) !== JSON.stringify(await storage.listSessions({})))
    throw new Error("Assistant fixture changed execution Sessions");
} finally {
  await storage.dispose();
}
