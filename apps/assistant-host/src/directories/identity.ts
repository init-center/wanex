import { realpath, stat } from "node:fs/promises";

/** Directory identity is descriptive. It conveys no execution permission. */
export interface DirectoryIdentity {
  readonly path: string;
  readonly device: string;
  readonly inode: string;
}

export async function inspectDirectory(path: string): Promise<DirectoryIdentity> {
  const canonical = await realpath(path);
  const value = await stat(canonical, { bigint: true });
  if (!value.isDirectory() || canonical.length > 4096 || /[\u0000-\u001f\u007f]/u.test(canonical))
    throw new Error("Folder is unavailable");
  return { path: canonical, device: String(value.dev), inode: String(value.ino) };
}

export function sameDirectory(left: DirectoryIdentity, right: DirectoryIdentity): boolean {
  return left.path === right.path && left.device === right.device && left.inode === right.inode;
}
