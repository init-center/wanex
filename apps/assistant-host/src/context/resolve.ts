import { createHash } from "node:crypto";
import type { ConfigEntryRecord, CoreStore } from "@wanex/storage";
import type { SessionTurnAdmissionCondition } from "@wanex/protocol";
import {
  InstructionContextCompiler,
  SemanticContextCompiler,
  type InstructionSnapshot,
  type PreparedAgentContext,
} from "@wanex/runtime/context";
import type { ResolveSessionTurnAgentContextRequest } from "@wanex/runtime/execution";
import type { WorkspaceEnvironmentContext } from "../workspace/model.js";
import { assistantInstructions } from "./instructions.js";

const PREFIX = "assistant.context.";
const MAX_BYTES = 131_072;

export async function resolveAssistantContext(options: {
  readonly storage: CoreStore;
  readonly request: ResolveSessionTurnAgentContextRequest;
  readonly base?: PreparedAgentContext;
  readonly workspace?: WorkspaceEnvironmentContext;
  readonly assistantText?: string;
  readonly beforeCompile?: () => Promise<void>;
}): Promise<{
  readonly context?: PreparedAgentContext;
  readonly condition?: SessionTurnAdmissionCondition;
}> {
  const { storage, request, base } = options;
  const bound =
    request.phase === "inheritance" && options.assistantText !== undefined
      ? undefined
      : (request.executionBinding ??
        (request.phase === "admission"
          ? (await storage.getSessionTurn(request.turnId))?.executionBinding
          : undefined));
  const references = bound?.admissionConditions?.filter(({ key }) => key.startsWith(PREFIX)) ?? [];
  if (references.length > 1) throw new Error("assistant context binding is ambiguous");
  // Never change instructions on work admitted before this product source existed.
  if (bound !== undefined && references.length === 0)
    return { ...(base === undefined ? {} : { context: base }) };
  let entry: ConfigEntryRecord;
  const reference = references[0];
  if (reference !== undefined) {
    const saved = await storage.getConfigEntry(reference.key);
    if (
      saved === null ||
      saved.revision !== reference.expectedRevision ||
      hash(saved.value) !== reference.expectedValueDigest
    ) {
      throw new Error("admitted assistant context is missing or changed");
    }
    entry = saved;
  } else {
    const value = {
      text: [assistantInstructions(options.workspace), options.assistantText]
        .filter(Boolean)
        .join("\n\n"),
    };
    if (Buffer.byteLength(value.text) > MAX_BYTES)
      throw new Error("assistant context exceeds its byte limit");
    const key = PREFIX + hash(value);
    const result = await storage.compareAndApplyConfigMutations({
      conditions: [{ key, expectedRevision: null }],
      puts: [{ key, value }],
      deletes: [],
    });
    const saved =
      result.kind === "applied"
        ? result.entries.find((item) => item.key === key)
        : await storage.getConfigEntry(key);
    if (saved === undefined || saved === null)
      throw new Error("assistant context publication failed");
    entry = saved;
  }
  const text = readText(entry);
  const product: InstructionSnapshot = {
    status: "available",
    sources: [
      {
        id: entry.key,
        scope: "global",
        path: entry.key,
        target: "assistant-host",
        content: text,
        order: 0,
        byteLength: Buffer.byteLength(text),
        hash: createHash("sha256").update(text).digest("hex"),
      },
    ],
    diagnostics: [],
  };
  return {
    context: {
      ...base,
      instructionSnapshot: {
        status: base?.instructionSnapshot?.status ?? "available",
        sources: [...product.sources, ...(base?.instructionSnapshot?.sources ?? [])].map(
          (source, order) => ({ ...source, order }),
        ),
        diagnostics: base?.instructionSnapshot?.diagnostics ?? [],
      },
      contextCompiler: {
        async compile(input) {
          await options.beforeCompile?.();
          return new InstructionContextCompiler({
            snapshot: product,
            downstream:
              base?.contextCompiler ?? new SemanticContextCompiler({ epochStore: storage }),
          }).compile(input);
        },
      },
    },
    condition: {
      key: entry.key,
      expectedRevision: entry.revision,
      expectedValueDigest: hash(entry.value),
    },
  };
}

function readText(entry: ConfigEntryRecord): string {
  const value = entry.value;
  const text =
    value !== null && typeof value === "object" && "text" in value ? value.text : undefined;
  if (
    value === null ||
    Array.isArray(value) ||
    typeof value !== "object" ||
    Object.keys(value).length !== 1 ||
    typeof text !== "string" ||
    text.length === 0 ||
    Buffer.byteLength(text) > MAX_BYTES ||
    entry.key !== PREFIX + hash(value)
  ) {
    throw new Error("admitted assistant context is corrupt");
  }
  return text;
}

function hash(value: unknown): string {
  return createHash("sha256").update(JSON.stringify(value)).digest("hex");
}
