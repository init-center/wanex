import {
  constants,
  copyFile as copyNativeFile,
  lstat,
  mkdir,
  open,
  opendir,
  realpath,
  rm,
} from "node:fs/promises";
import { dirname, isAbsolute, relative, resolve, sep } from "node:path";
import type {
  ExecutionDirectoryEntry,
  ExecutionFileEffect,
  ExecutionFileMetadata,
  ExecutionFileSystem,
} from "./types.js";

interface NativeFileSystemRoot {
  readonly id: string;
  readonly path: string;
  readonly effects: ReadonlySet<ExecutionFileEffect>;
  readonly readOnlyPaths: readonly string[];
}

export class NativeExecutionFileSystem implements ExecutionFileSystem {
  readonly #roots: readonly NativeFileSystemRoot[];
  readonly #maxReadBytes: number;
  readonly #maxDirectoryEntries: number;
  readonly #assertOpen: () => void;

  private constructor(options: {
    readonly roots: readonly NativeFileSystemRoot[];
    readonly maxReadBytes: number;
    readonly maxDirectoryEntries: number;
    readonly assertOpen: () => void;
  }) {
    this.#roots = options.roots;
    this.#maxReadBytes = options.maxReadBytes;
    this.#maxDirectoryEntries = options.maxDirectoryEntries;
    this.#assertOpen = options.assertOpen;
  }

  static async create(options: {
    readonly roots: readonly {
      readonly id: string;
      readonly path: string;
      readonly effects: readonly ExecutionFileEffect[];
      readonly readOnlyPaths?: readonly string[];
    }[];
    readonly maxReadBytes: number;
    readonly maxDirectoryEntries: number;
    readonly assertOpen: () => void;
  }): Promise<NativeExecutionFileSystem> {
    const roots: NativeFileSystemRoot[] = [];
    for (const root of options.roots) {
      if (!isAbsolute(root.path)) {
        throw new Error(
          `execution filesystem root must be absolute: ${root.id}`,
        );
      }
      const canonical = await realpath(resolve(root.path));
      if (roots.some((entry) => entry.id === root.id)) {
        throw new Error(`execution filesystem root is duplicated: ${root.id}`);
      }
      const overlap = roots.find(
        (entry) =>
          contained(entry.path, canonical) || contained(canonical, entry.path),
      );
      if (overlap !== undefined) {
        throw new Error(
          `execution filesystem roots overlap: ${overlap.id}, ${root.id}`,
        );
      }
      roots.push({
        id: root.id,
        path: canonical,
        effects: new Set(root.effects),
        readOnlyPaths: (root.readOnlyPaths ?? []).map(path => resolve(canonical, path)),
      });
    }
    return new NativeExecutionFileSystem({
      roots,
      maxReadBytes: options.maxReadBytes,
      maxDirectoryEntries: options.maxDirectoryEntries,
      assertOpen: options.assertOpen,
    });
  }

  async canonicalize(path: string): Promise<string> {
    this.#assertOpen();
    const { root } = await this.#authorize(path, "read", true);
    const canonical = await realpath(resolve(path));
    if (!contained(root.path, canonical)) throw accessDenied(path);
    return canonical;
  }

  async resolveWorkingDirectory(path: string): Promise<string> {
    this.#assertOpen();
    if (!isAbsolute(path) || path.includes("\0")) throw accessDenied(path);
    const canonical = await realpath(resolve(path));
    if (!this.#roots.some((root) => contained(root.path, canonical))) {
      throw accessDenied(path);
    }
    const metadata = await lstat(canonical);
    if (!metadata.isDirectory()) {
      throw new Error("execution process working directory is not a directory");
    }
    return canonical;
  }

  async metadata(path: string): Promise<ExecutionFileMetadata | null> {
    this.#assertOpen();
    await this.#authorize(path, "read", false);
    try {
      const value = await lstat(resolve(path), { bigint: true });
      return {
        ...(process.platform === "win32" ? {} : { mode: Number(value.mode) & 0o7777 }),
        device: String(value.dev),
        inode: String(value.ino),
        kind: value.isFile()
          ? "file"
          : value.isDirectory()
            ? "directory"
            : value.isSymbolicLink()
              ? "symlink"
              : "other",
        size: Number(value.size),
        modifiedAt: Number(value.mtimeNs / 1_000_000n) + Number(value.mtimeNs % 1_000_000n) / 1_000_000,
      };
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === "ENOENT") return null;
      throw error;
    }
  }

  async copyFile(
    source: string,
    destination: string,
    options: { readonly overwrite?: boolean; readonly clone?: boolean } = {},
  ): Promise<{ readonly bytes: number; readonly cloned: boolean }> {
    this.#assertOpen();
    await this.#authorize(source, "read", true);
    await this.#authorize(
      destination,
      options.overwrite === true ? "write" : "create",
      false,
    );
    const sourcePath = resolve(source);
    const destinationPath = resolve(destination);
    const sourceMetadata = await lstat(sourcePath, { bigint: true });
    if (!sourceMetadata.isFile()) {
      throw new Error("execution filesystem copy source is not a regular file");
    }
    const destinationMetadata = await lstat(destinationPath).catch((error) => {
      if (missing(error)) return null;
      throw error;
    });
    if (destinationMetadata !== null) {
      if (options.overwrite !== true) {
        throw Object.assign(new Error("execution filesystem copy destination exists"), {
          code: "EEXIST",
        });
      }
      if (!destinationMetadata.isFile()) {
        throw new Error("execution filesystem copy destination is not a regular file");
      }
    } else if (options.overwrite === true) {
      // Overwriting a non-existent destination creates a new file and must authorize "create".
      await this.#authorize(destination, "create", false);
    }
    const exclusive = destinationMetadata === null ? constants.COPYFILE_EXCL : 0;
    if (options.clone === true) {
      try {
        await copyNativeFile(
          sourcePath,
          destinationPath,
          constants.COPYFILE_FICLONE_FORCE | exclusive,
        );
        return { bytes: Number(sourceMetadata.size), cloned: true };
      } catch (error) {
        if (!cloneUnavailable(error)) throw error;
      }
    }
    await copyNativeFile(sourcePath, destinationPath, exclusive);
    return { bytes: Number(sourceMetadata.size), cloned: false };
  }

  async read(path: string): Promise<Uint8Array> {
    this.#assertOpen();
    await this.#authorize(path, "read", true);
    const target = resolve(path);
    // One descriptor pins replacements; the two metadata checks detect ordinary
    // concurrent in-place writes. This is detection, not an external-writer lock.
    const handle = await open(target, constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0));
    try {
      const before = await handle.stat({ bigint: true });
      if (!before.isFile()) throw new Error("execution filesystem path is not a file");
      if (before.size > BigInt(this.#maxReadBytes)) {
        throw new Error(`execution filesystem read exceeds ${this.#maxReadBytes} bytes`);
      }
      const size = Number(before.size);
      const bytes = Buffer.alloc(size);
      let offset = 0;
      while (offset < size) {
        const read = await handle.read(bytes, offset, size - offset, offset);
        if (read.bytesRead === 0) break;
        offset += read.bytesRead;
      }
      const after = await handle.stat({ bigint: true });
      const current = await lstat(target, { bigint: true });
      const unchanged = (value: typeof before): boolean =>
        value.dev === before.dev && value.ino === before.ino &&
        value.size === before.size && value.mtimeNs === before.mtimeNs &&
        value.ctimeNs === before.ctimeNs;
      this.#assertOpen();
      await this.#authorize(path, "read", true);
      if (offset !== size || !unchanged(after) || !unchanged(current)) {
        throw new Error("execution filesystem file changed during read; read again");
      }
      return bytes;
    } finally {
      await handle.close();
    }
  }

  async readRange(
    path: string,
    options: { readonly offset: number; readonly length: number },
  ): Promise<Uint8Array> {
    this.#assertOpen();
    await this.#authorize(path, "read", true);
    validateReadRange(options);
    if (options.length > this.#maxReadBytes) {
      throw new Error(
        `execution filesystem read range exceeds ${this.#maxReadBytes} bytes`,
      );
    }
    const target = resolve(path);
    const metadata = await lstat(target);
    if (!metadata.isFile())
      throw new Error("execution filesystem path is not a file");
    if (options.offset >= metadata.size || options.length === 0)
      return new Uint8Array();
    const length = Math.min(options.length, metadata.size - options.offset);
    const handle = await open(target, constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0));
    try {
      const buffer = Buffer.alloc(length);
      const result = await handle.read(buffer, 0, length, options.offset);
      return Uint8Array.from(buffer.subarray(0, result.bytesRead));
    } finally {
      await handle.close();
    }
  }

  async list(path: string): Promise<readonly ExecutionDirectoryEntry[]> {
    this.#assertOpen();
    await this.#authorize(path, "read", true);
    const directory = await opendir(resolve(path));
    const entries: ExecutionDirectoryEntry[] = [];
    // Stop at the configured boundary instead of allocating the entire directory.
    // Async iteration closes the directory on success, limit failure and cancellation.
    for await (const entry of directory) {
      this.#assertOpen();
      if (entries.length === this.#maxDirectoryEntries) {
        throw new Error(`execution filesystem directory exceeds ${this.#maxDirectoryEntries} entries`);
      }
      entries.push({ name: entry.name, kind: entry.isFile() ? "file" : entry.isDirectory() ? "directory" : entry.isSymbolicLink() ? "symlink" : "other" });
    }
    await this.#authorize(path, "read", true);
    return entries.sort((left, right) => left.name.localeCompare(right.name));
  }

  async createDirectory(
    path: string,
    options: { readonly recursive?: boolean } = {},
  ): Promise<void> {
    this.#assertOpen();
    await this.#authorize(path, "create", false);
    await mkdir(resolve(path), { recursive: options.recursive ?? false });
  }

  async remove(
    path: string,
    options: { readonly recursive?: boolean } = {},
  ): Promise<void> {
    this.#assertOpen();
    const { root, projected } = await this.#authorize(path, "remove", false);
    if (samePath(projected, root.path)) {
      throw new Error("execution filesystem cannot remove an admitted root");
    }
    await rm(projected, {
      recursive: options.recursive ?? false,
      force: false,
    });
  }

  async #authorize(
    input: string,
    effect: ExecutionFileEffect,
    requireTarget: boolean,
  ): Promise<{ readonly root: NativeFileSystemRoot; readonly projected: string }> {
    if (!isAbsolute(input) || input.includes("\0")) throw accessDenied(input);
    const target = resolve(input);
    let current = target;
    while (true) {
      try {
        const canonical = await realpath(current);
        const suffix = relative(current, target);
        const projected = resolve(canonical, suffix);
        const root = this.#roots.find(
          (entry) =>
            entry.effects.has(effect) && contained(entry.path, projected),
        );
        if (root === undefined) throw accessDenied(input);
        if (effect !== "read" && root.readOnlyPaths.some(path => contained(path, projected) || (effect === "remove" && contained(projected, path)))) throw accessDenied(input);
        if (requireTarget && current !== target) {
          throw Object.assign(
            new Error("execution filesystem path does not exist"),
            {
              code: "ENOENT",
            },
          );
        }
        return { root, projected };
      } catch (error) {
        if (!missing(error)) throw error;
      }
      const parent = dirname(current);
      if (parent === current) throw accessDenied(input);
      current = parent;
    }
  }
}

const CASE_INSENSITIVE_PLATFORM =
  process.platform === "win32" || process.platform === "darwin";

function normalizeForComparison(path: string): string {
  return CASE_INSENSITIVE_PLATFORM ? path.toLowerCase() : path;
}

function samePath(left: string, right: string): boolean {
  return normalizeForComparison(left) === normalizeForComparison(right);
}

function validateReadRange(options: {
  readonly offset: number;
  readonly length: number;
}): void {
  if (!Number.isSafeInteger(options.offset) || options.offset < 0) {
    throw new Error(
      "execution filesystem read range offset must be a non-negative safe integer",
    );
  }
  if (!Number.isSafeInteger(options.length) || options.length <= 0) {
    throw new Error(
      "execution filesystem read range length must be a positive safe integer",
    );
  }
}

function contained(root: string, target: string): boolean {
  const normalizedRoot = normalizeForComparison(root);
  const normalizedTarget = normalizeForComparison(target);
  if (normalizedRoot === normalizedTarget) return true;
  const path = relative(normalizedRoot, normalizedTarget);
  return (
    path.length > 0 &&
    path !== ".." &&
    !path.startsWith(`..${sep}`) &&
    !isAbsolute(path)
  );
}

function missing(error: unknown): boolean {
  const code = (error as NodeJS.ErrnoException).code;
  return code === "ENOENT" || code === "ENOTDIR";
}

function cloneUnavailable(error: unknown): boolean {
  const code = (error as NodeJS.ErrnoException).code;
  return code === "ENOTSUP" || code === "EOPNOTSUPP" || code === "EINVAL" ||
    code === "EXDEV" || code === "ENOSYS";
}

function accessDenied(path: string): Error {
  return new Error(
    `execution filesystem access is outside admitted roots: ${path}`,
  );
}
