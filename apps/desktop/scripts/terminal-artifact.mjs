import { createRequire } from "node:module";
import { chmod, cp, mkdir, readdir, readFile, rm, lstat, writeFile } from "node:fs/promises";
import { createHash } from "node:crypto";
import { dirname, join, relative } from "node:path";

const require = createRequire(import.meta.url);
/** Target-only N-API payload. Production builds never resolve workspace packages at runtime. */
export async function stageTerminalArtifact(destination) {
  const source = dirname(require.resolve("node-pty/package.json"));
  await rm(destination, { recursive: true, force: true }); await mkdir(destination, { recursive: true });
  await cp(join(source, "lib"), join(destination, "lib"), { recursive: true, filter: path => !/\.(?:test\.js|map|test\.js\.map)$/.test(path) });
  const target = `${process.platform}-${process.arch}`;
  await cp(join(source, "prebuilds", target), join(destination, "prebuilds", target), { recursive: true, filter: path => !path.endsWith(".pdb") });
  if (process.platform !== "win32") await chmod(join(destination, "prebuilds", target, "spawn-helper"), 0o755);
  else await cp(join(source, "build/Release/conpty"), join(destination, "build/Release/conpty"), { recursive: true });
  await cp(join(source, "LICENSE"), join(destination, "LICENSE"));
  const files = await artifactFiles(destination);
  await writeFile(join(destination, "manifest.json"), JSON.stringify({ package: "node-pty", version: "1.1.0", target, files }, null, 2) + "\n");
  return { target, files };
}
async function artifactFiles(root, directory = root) {
  const files = [];
  for (const name of (await readdir(directory)).sort()) {
    const path = join(directory, name);
    const status = await lstat(path);
    if (status.isSymbolicLink() || (!status.isFile() && !status.isDirectory())) throw new Error("Terminal artifact contains a non-regular entry");
    if (status.isDirectory()) files.push(...await artifactFiles(root, path));
    else if (name !== "manifest.json") files.push({ path: relative(root, path).replaceAll("\\", "/"), sha256: createHash("sha256").update(await readFile(path)).digest("hex") });
  }
  return files;
}
export async function verifyTerminalArtifact(root) {
  const manifest = JSON.parse(await readFile(join(root, "manifest.json"), "utf8"));
  if (manifest.package !== "node-pty" || manifest.version !== "1.1.0" || manifest.target !== `${process.platform}-${process.arch}` || JSON.stringify(await artifactFiles(root)) !== JSON.stringify(manifest.files)) throw new Error("Terminal artifact is not intact");
  if (process.platform !== "win32" && ((await lstat(join(root, "prebuilds", manifest.target, "spawn-helper"))).mode & 0o111) === 0) throw new Error("Terminal helper is not executable");
  return manifest;
}
