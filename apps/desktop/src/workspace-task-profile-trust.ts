import { randomUUID } from "node:crypto";
import { mkdir, readFile, rename, writeFile } from "node:fs/promises";
import { dirname } from "node:path";
import type {
  WorkspaceTaskProfile,
  WorkspaceTaskProfilePolicy,
} from "@wanex/assistant-host";

const TRUST_VERSION = 1;
const MAX_TRUST_BYTES = 64 * 1024;

export type WorkspaceTaskProfileTrustRequest =
  Parameters<WorkspaceTaskProfilePolicy["authorize"]>[0];

interface TrustEntry {
  readonly rootId: string;
  readonly rootPath: string;
  readonly device: string;
  readonly inode: string;
  readonly digest: string;
  readonly approvedAt: number;
}

interface TrustDocument {
  readonly version: 1;
  readonly entries: readonly TrustEntry[];
}

export const DESKTOP_TASK_PROFILE_PROGRAMS: ReadonlySet<string> = new Set([
  "bun",
  "cargo",
  "cmake",
  "composer",
  "deno",
  "dotnet",
  "go",
  "gradle",
  "java",
  "make",
  "mvn",
  "ninja",
  "node",
  "npm",
  "npx",
  "php",
  "pip",
  "pip3",
  "pnpm",
  "python",
  "python3",
  "ruby",
  "rustc",
  "swift",
  "uv",
  "xcodebuild",
  "yarn",
]);

/** A trust record is scoped to the exact project identity and profile digest. */
export function createDesktopWorkspaceTaskProfilePolicy(options: {
  readonly filePath: string;
  readonly confirm: (request: WorkspaceTaskProfileTrustRequest) => Promise<boolean>;
}): WorkspaceTaskProfilePolicy {
  const trust = new ProfileTrustStore(options.filePath);
  const pending = new Map<string, Promise<boolean>>();
  return Object.freeze({
    allowedPrograms: DESKTOP_TASK_PROFILE_PROGRAMS,
    async authorize(request: WorkspaceTaskProfileTrustRequest) {
      if (await trust.matches(request)) return true;
      const key = JSON.stringify([
        request.rootId,
        request.rootPath,
        request.device,
        request.inode,
        request.digest,
      ]);
      const existing = pending.get(key);
      if (existing !== undefined) return await existing;
      const decision = (async () => {
        if (!await options.confirm(request)) return false;
        await trust.approve(request);
        return true;
      })();
      pending.set(key, decision);
      try {
        return await decision;
      } finally {
        pending.delete(key);
      }
    },
  });
}

export function workspaceTaskProfileCommands(profile: WorkspaceTaskProfile): readonly string[] {
  const commands = [
    ...(profile.prepare ?? []),
    ...(profile.verify ?? []),
    ...(profile.preview === undefined || profile.preview.provider === "none" || profile.preview.launch === undefined
      ? []
      : [profile.preview.launch]),
  ];
  return commands.map(({ program, args }) => redactCommand([program, ...(args ?? [])]));
}

export function formatWorkspaceTaskProfileTrustDetail(
  request: WorkspaceTaskProfileTrustRequest,
  labels: {
    readonly project: string;
    readonly commands: string;
    readonly copy: string;
    readonly reuse: string;
    readonly digest: string;
    readonly invalidation: string;
  },
): string {
  const commands = workspaceTaskProfileCommands(request.profile);
  const shown = commands.slice(0, 12).map((command) => `• ${boundedLine(command, 500)}`);
  if (commands.length > shown.length) shown.push(`• ${commands.length - shown.length} more`);
  const materialize = request.profile.materialize;
  const copy = (materialize?.copy ?? []).slice(0, 8).map((pattern) => boundedLine(pattern));
  const reuse = (materialize?.reuse ?? []).slice(0, 8).map((pattern) => boundedLine(pattern));
  return [
    `${labels.project}: ${boundedLine(request.rootPath, 1000)}`,
    `${labels.commands}:\n${shown.length === 0 ? "• none" : shown.join("\n")}`,
    `${labels.copy}: ${copy.length === 0 ? "none" : copy.join(", ")}`,
    `${labels.reuse}: ${reuse.length === 0 ? "none" : reuse.join(", ")}`,
    `${labels.digest}: ${request.digest.slice(0, 16)}…`,
    labels.invalidation,
  ].join("\n\n");
}

class ProfileTrustStore {
  readonly #filePath: string;
  #document: Promise<TrustDocument> | undefined;
  #queue: Promise<unknown> = Promise.resolve();

  constructor(filePath: string) {
    this.#filePath = filePath;
  }

  async matches(request: WorkspaceTaskProfileTrustRequest): Promise<boolean> {
    const document = await this.#load();
    const entry = document.entries.find((candidate) => candidate.rootId === request.rootId);
    return entry !== undefined &&
      entry.rootPath === request.rootPath &&
      entry.device === request.device &&
      entry.inode === request.inode &&
      entry.digest === request.digest;
  }

  async approve(request: WorkspaceTaskProfileTrustRequest): Promise<void> {
    this.#queue = this.#queue.then(async () => {
      const current = await this.#load();
      const next: TrustEntry = {
        rootId: request.rootId,
        rootPath: request.rootPath,
        device: request.device,
        inode: request.inode,
        digest: request.digest,
        approvedAt: Date.now(),
      };
      const entries = [
        ...current.entries.filter((entry) => entry.rootId !== request.rootId),
        next,
      ].slice(-128);
      const document: TrustDocument = { version: TRUST_VERSION, entries };
      await mkdir(dirname(this.#filePath), { recursive: true });
      const temporary = `${this.#filePath}.${process.pid}.${randomUUID()}.tmp`;
      await writeFile(temporary, JSON.stringify(document), {
        encoding: "utf8",
        mode: 0o600,
      });
      await rename(temporary, this.#filePath);
      this.#document = Promise.resolve(document);
    });
    await this.#queue;
  }

  async #load(): Promise<TrustDocument> {
    this.#document ??= this.#read();
    return await this.#document;
  }

  async #read(): Promise<TrustDocument> {
    try {
      const bytes = await readFile(this.#filePath);
      if (bytes.byteLength > MAX_TRUST_BYTES) return emptyDocument();
      const value: unknown = JSON.parse(bytes.toString("utf8"));
      return parseDocument(value) ?? emptyDocument();
    } catch {
      return emptyDocument();
    }
  }
}

function parseDocument(value: unknown): TrustDocument | undefined {
  if (!record(value) || Object.keys(value).some((key) => key !== "version" && key !== "entries")) return undefined;
  if (value.version !== TRUST_VERSION || !Array.isArray(value.entries) || value.entries.length > 128) return undefined;
  const entries: TrustEntry[] = [];
  for (const candidate of value.entries) {
    if (!record(candidate) ||
        Object.keys(candidate).some((key) => !["rootId", "rootPath", "device", "inode", "digest", "approvedAt"].includes(key)) ||
        !bounded(candidate.rootId) ||
        !bounded(candidate.rootPath) ||
        !bounded(candidate.device) ||
        !bounded(candidate.inode) ||
        typeof candidate.digest !== "string" ||
        !/^[a-f0-9]{64}$/u.test(candidate.digest) ||
        !Number.isSafeInteger(candidate.approvedAt)) return undefined;
    entries.push({
      rootId: candidate.rootId,
      rootPath: candidate.rootPath,
      device: candidate.device,
      inode: candidate.inode,
      digest: candidate.digest,
      approvedAt: candidate.approvedAt as number,
    });
  }
  return { version: TRUST_VERSION, entries };
}

function emptyDocument(): TrustDocument {
  return { version: TRUST_VERSION, entries: [] };
}

function bounded(value: unknown): value is string {
  return typeof value === "string" &&
    value.length > 0 &&
    Buffer.byteLength(value, "utf8") <= 4096 &&
    !/[\u0000-\u001f\u007f]/u.test(value);
}

function record(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

function redactCommand(values: readonly string[]): string {
  let hidden = false;
  return values.map((value, index) => {
    if (index > 0 && hidden) {
      hidden = false;
      return "[redacted]";
    }
    if (index > 0 && /(?:token|password|secret|api[-_]?key|authorization)=/iu.test(value)) {
      return `${value.slice(0, value.indexOf("="))}=[redacted]`;
    }
    if (index > 0 && /^--?.*(?:token|password|secret|api[-_]?key|authorization)$/iu.test(value)) {
      hidden = true;
      return value;
    }
    return value;
  }).join(" ");
}

function boundedLine(value: string, maximum = 300): string {
  const clean = value.replace(/[\p{Cc}]/gu, " ");
  return clean.length > maximum ? `${clean.slice(0, maximum - 1)}…` : clean;
}
