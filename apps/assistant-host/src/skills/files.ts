import { constants } from "node:fs";
import { open, readdir, realpath, mkdir, type FileHandle } from "node:fs/promises";
import { dirname, join, resolve } from "node:path";

async function readBounded(file: FileHandle, maximum: number): Promise<Buffer> {
  const chunks: Buffer[] = [];
  let total = 0;
  while (true) {
    const chunk = Buffer.alloc(Math.min(65_536, maximum + 1 - total));
    const { bytesRead } = await file.read(chunk);
    if (!bytesRead) return Buffer.concat(chunks, total);
    total += bytesRead;
    if (total > maximum) throw new Error("Skill file exceeds read limit");
    chunks.push(chunk.subarray(0, bytesRead));
  }
}
export async function safeRead(path: string): Promise<string> {
  const file = await open(path, constants.O_RDONLY | constants.O_NOFOLLOW);
  try {
    const info = await file.stat();
    if (!info.isFile() || info.size > 65_536 || await realpath(path) !== resolve(path)) throw new Error("Unsafe Skill file");
    return new TextDecoder("utf-8", { fatal: true }).decode(await readBounded(file, 65_536));
  } finally { await file.close(); }
}
export async function readPackage(directory: string, limits = { bytes: 2 * 1024 * 1024, files: 128 }) {
  const files: { path: string; bytes: Buffer }[] = [];
  let size = 0, entriesSeen = 0;
  async function walk(path: string, prefix: string) {
    const entries = await readdir(path, { withFileTypes: true });
    if ((entriesSeen += entries.length) > limits.files * 9) throw new Error("Skill file limit exceeded");
    for (const entry of entries) {
      if (entry.name.startsWith(".")) continue;
      if (entry.isSymbolicLink()) throw new Error("Skill symlinks are not supported");
      const relative = prefix + entry.name, absolute = join(path, entry.name);
      if (entry.isDirectory()) { if (relative.split("/").length > 8) throw new Error("Skill nesting exceeds limit"); await walk(absolute, relative + "/"); }
      else {
        const file = await open(absolute, constants.O_RDONLY | constants.O_NOFOLLOW);
        try { const stat = await file.stat(); if (!stat.isFile() || files.length >= limits.files || (size += stat.size) > limits.bytes || await realpath(absolute) !== resolve(absolute)) throw new Error("Unsafe Skill file"); const bytes = await readBounded(file, Math.min(stat.size, limits.bytes)); if (bytes.length !== stat.size || size > limits.bytes) throw new Error("Skill file changed while reading"); files.push({ path: relative, bytes }); } finally { await file.close(); }
      }
    }
  }
  await walk(directory, "");
  return files.sort((a, b) => a.path.localeCompare(b.path));
}
export async function writePackage(directory: string, files: readonly { path: string; bytes: Buffer }[]) {
  for (const file of files) {
    const path = join(directory, file.path);
    await mkdir(dirname(path), { recursive: true, mode: 0o700 });
    const handle = await open(path, constants.O_WRONLY | constants.O_CREAT | constants.O_EXCL | constants.O_NOFOLLOW, 0o600);
    try { await handle.writeFile(file.bytes); } finally { await handle.close(); }
  }
}
