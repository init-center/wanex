import { mkdir } from "node:fs/promises";
import { isAbsolute, join, resolve } from "node:path";
import { createStorageTestStore } from "@wanex/storage/testing";
import { createStoredProjects } from "../apps/assistant-host/src/assistants/projects.js";
const [output] = process.argv.slice(2);
const root = resolve(import.meta.dirname, "..");
if (
  !output ||
  !isAbsolute(output) ||
  !output.startsWith(join(root, "target/team-desktop-proof/run-"))
)
  throw new Error("Project fixture requires an isolated Desktop proof directory");
const directory = join(output, "selected-project");
await mkdir(directory, { recursive: true });
const storage = createStorageTestStore({
  kind: "local-system-service",
  mode: "persistent",
  storeDir: join(output, "profile/profiles/development"),
  serviceBin: join(root, "target/debug/wanex-system-service"),
});
try {
  const before = await storage.listSessions({});
  const result = await createStoredProjects(storage, storage, async () => directory).pick();
  const after = await storage.listSessions({});
  if (JSON.stringify(before) !== JSON.stringify(after))
    throw new Error("Selecting a knowledge directory changed execution Sessions");
  console.log(JSON.stringify(result));
} finally {
  await storage.dispose();
}
