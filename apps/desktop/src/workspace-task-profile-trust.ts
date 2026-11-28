import type {
  LocalConfigurationPort,
  WorkspaceTaskProfile,
  WorkspaceTaskProfilePolicy,
} from "@wanex/assistant-host";

const TRUST_VERSION = 2;
const TRUST_CONFIG_KEY = "desktop.workspace_task_profile_trust.v2";
const MAX_CAS_RETRIES = 4;

export type WorkspaceTaskProfileTrustRequest =
  Parameters<WorkspaceTaskProfilePolicy["authorize"]>[0];

interface TrustEntry {
  readonly rootId: string;
  readonly rootPath: string;
  readonly device: string;
  readonly inode: string;
  readonly approvedAt: number;
}

interface TrustDocument {
  readonly version: 2;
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

/** Trust is scoped to the canonical project identity, stored durably in SQLite config. */
export function createDesktopWorkspaceTaskProfilePolicy(options: {
  readonly configuration?: LocalConfigurationPort;
  readonly getConfiguration?: () => LocalConfigurationPort;
  readonly confirm: (request: WorkspaceTaskProfileTrustRequest) => Promise<boolean>;
}): WorkspaceTaskProfilePolicy {
  const resolveConfiguration = options.getConfiguration ?? (() => {
    if (options.configuration === undefined) {
      throw new Error("Desktop workspace task profile trust requires configuration storage");
    }
    return options.configuration;
  });
  const trust = new ProfileTrustStore(resolveConfiguration);
  const pending = new Map<string, Promise<boolean>>();
  return Object.freeze({
    allowedPrograms: DESKTOP_TASK_PROFILE_PROGRAMS,
    async authorize(request: WorkspaceTaskProfileTrustRequest) {
      if (await trust.matches(request)) return true;
      const key = JSON.stringify([
        request.rootPath,
        request.device,
        request.inode,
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
  readonly #getConfiguration: () => LocalConfigurationPort;
  #queue: Promise<void> = Promise.resolve();

  constructor(getConfiguration: () => LocalConfigurationPort) {
    this.#getConfiguration = getConfiguration;
  }

  async matches(request: WorkspaceTaskProfileTrustRequest): Promise<boolean> {
    const document = await this.#read();
    const entry = document.entries.find((candidate) => candidate.rootPath === request.rootPath);
    return entry !== undefined &&
      entry.device === request.device &&
      entry.inode === request.inode;
  }

  approve(request: WorkspaceTaskProfileTrustRequest): Promise<void> {
    const operation = this.#queue.then(async () => {
      const configuration = this.#getConfiguration();
      for (let attempt = 0; attempt < MAX_CAS_RETRIES; attempt += 1) {
        const entry = await configuration.getConfigEntry(TRUST_CONFIG_KEY);
        const current = parseDocument(entry?.value) ?? emptyDocument();
        const next: TrustEntry = {
          rootId: request.rootId,
          rootPath: request.rootPath,
          device: request.device,
          inode: request.inode,
          approvedAt: Date.now(),
        };
        const entries = [
          ...current.entries.filter((candidate) => candidate.rootPath !== request.rootPath),
          next,
        ].slice(-128);
        const result = await configuration.compareAndApplyConfigMutations({
          conditions: [{ key: TRUST_CONFIG_KEY, expectedRevision: entry?.revision ?? null }],
          puts: [{
            key: TRUST_CONFIG_KEY,
            value: {
              version: TRUST_VERSION,
              entries: entries.map((item) => ({ ...item })),
            },
          }],
          deletes: [],
        });
        if (result.kind === "applied") return;
      }
      throw new Error("Workspace task profile trust changed concurrently");
    });
    this.#queue = operation.catch(() => {});
    return operation;
  }

  async #read(): Promise<TrustDocument> {
    try {
      const saved = await this.#getConfiguration().getConfig(TRUST_CONFIG_KEY);
      return parseDocument(saved) ?? emptyDocument();
    } catch {
      return emptyDocument();
    }
  }
}

function parseDocument(value: unknown): TrustDocument | undefined {
  if (!record(value)) return undefined;
  if (value.version !== TRUST_VERSION || !Array.isArray(value.entries) || value.entries.length > 128) {
    return undefined;
  }
  const entries: TrustEntry[] = [];
  for (const candidate of value.entries) {
    if (!record(candidate) ||
        !bounded(candidate.rootId) ||
        !bounded(candidate.rootPath) ||
        !bounded(candidate.device) ||
        !bounded(candidate.inode) ||
        !Number.isSafeInteger(candidate.approvedAt)) {
      return undefined;
    }
    entries.push({
      rootId: candidate.rootId,
      rootPath: candidate.rootPath,
      device: candidate.device,
      inode: candidate.inode,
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
