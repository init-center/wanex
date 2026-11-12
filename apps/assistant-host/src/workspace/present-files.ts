import { createHash } from "node:crypto";
import { basename, extname } from "node:path";
import type { ExecutionFileSystem } from "@wanex/runtime/execution";
import { jsonToolResultContent, type ToolInvocation, type ToolOutputResourceRequest, type ToolExecutionResult } from "@wanex/runtime/tools";
import type { JsonValue } from "@wanex/protocol";
import { workspaceInput } from "./input.js";

/** Shares bounded staging/publication while each execution owner resolves its own authorized paths. */
export async function presentWorkspaceFiles(invocation: ToolInvocation, read: (target: Record<string, JsonValue>) => Promise<{ readonly canonical: string; readonly file: ToolOutputResourceRequest }>, assertAuthority: () => Promise<void>): Promise<ToolExecutionResult> {
  const input = workspaceInput(invocation.input);
  if (!Array.isArray(input.files) || input.files.length < 1 || input.files.length > 8) throw new Error("Select 1 to 8 files to deliver");
  const prepared = new Map<string, ToolOutputResourceRequest>();
  let total = 0;
  for (const value of input.files) {
    const { canonical, file } = await read(workspaceInput(value));
    if (prepared.has(canonical)) continue;
    total += file.content.byteLength;
    if (total > 16 * 1024 * 1024) throw new Error("Delivered selection exceeds 16 MiB");
    prepared.set(canonical, file);
  }
  // Validate the entire selection and live authority before publishing any resource.
  await assertAuthority();
  if (invocation.signal?.aborted) throw new Error("workspace operation cancelled");
  const files = [...prepared.values()], content = [];
  for (const file of files) content.push(await invocation.resources.publish(file));
  return { outcome: "succeeded", toolCallId: invocation.toolCallId, content: [...content, ...jsonToolResultContent({ files: content.map((resource, index) => ({ resourceId: resource.resourceId, sha256: resource.sha256, name: files[index]!.label! })) })] };
}

const formats: Readonly<Record<string, string>> = {
  ".md": "text/markdown", ".markdown": "text/markdown", ".txt": "text/plain", ".csv": "text/csv",
  ".json": "application/json", ".pdf": "application/pdf", ".png": "image/png", ".jpg": "image/jpeg", ".jpeg": "image/jpeg",
  ".webp": "image/webp", ".gif": "image/gif", ".svg": "image/svg+xml", ".html": "text/html", ".zip": "application/zip",
  ".docx": "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
  ".xlsx": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
  ".pptx": "application/vnd.openxmlformats-officedocument.presentationml.presentation",
};
/** Bounded immutable copy; publication and provenance belong to the tool runtime. */
export async function readDeliveredFile(fs: ExecutionFileSystem, path: string, expectedSha256?: unknown): Promise<ToolOutputResourceRequest> {
  const before = await fs.metadata(path);
  if (!before || before.kind !== "file") throw new Error("Only existing regular files can be delivered");
  if (before.size < 1 || before.size > 4 * 1024 * 1024) throw new Error("Deliverable must contain 1 byte to 4 MiB");
  const content = await fs.read(path);
  const after = await fs.metadata(path);
  if (!after || after.kind !== "file" || before.device !== after.device || before.inode !== after.inode || before.size !== after.size || before.modifiedAt !== after.modifiedAt || content.byteLength !== before.size) throw new Error("File changed while being prepared; read it again before delivery");
  const sha256 = createHash("sha256").update(content).digest("hex");
  if (expectedSha256 !== undefined && expectedSha256 !== sha256) throw new Error("File version does not match the expected content");
  const mediaType = formats[extname(path).toLowerCase()] ?? "application/octet-stream";
  return { content, mediaType, label: basename(path), kind: mediaType.startsWith("image/") && mediaType !== "image/svg+xml" ? "image" : mediaType.startsWith("text/") || mediaType === "application/pdf" ? "document" : "file" };
}
