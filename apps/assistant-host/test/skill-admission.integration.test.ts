import { handleSessionTitleRequest } from "./support/session-title.js";
import { createServer } from "node:http";
import { mkdtemp, mkdir, realpath, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, it } from "vite-plus/test";
import { EnvSecretProvider, SecretResolver } from "@wanex/runtime/secrets";
import { startWorkspaceAssistantHostInternal } from "../src/application/workspace.js";
import { createAssistantHostHandle } from "../src/application/assistant.js";

type Wire = { messages: { role: string; content?: unknown; tool_calls?: unknown[] }[]; tools?: { function: { name: string } }[] };
it("admits personal/project skills into real execution, isolates selection and freezes activation after disabling", async () => {
  const directory = await mkdtemp(join(tmpdir(), "wanex-skill-admission-"));
  const project = join(directory, "project"); await mkdir(project);
  const requests: Wire[] = [];
  let release = () => {}, hold = false, desiredSkill = "personal-check", useMcp = false, mcpCalls = 0;
  const provider = createServer(async (req, res) => {
    const chunks: Buffer[] = []; for await (const chunk of req) chunks.push(Buffer.from(chunk));
    const wire = JSON.parse(Buffer.concat(chunks).toString()) as Wire;
    if (handleSessionTitleRequest(wire, res)) return;
    requests.push(wire);
    let lastUserIndex = 0;
    wire.messages.forEach((message, index) => { if (message.role === "user") lastUserIndex = index; });
    const current = wire.messages.slice(lastUserIndex);
    if (hold && !current.some(message => message.role === "tool")) { await new Promise<void>(resolve => { release = resolve; res.once("close", resolve); }); }
    const toolName = useMcp ? "selected-tools__echo" : desiredSkill.startsWith("project:") ? "workspace_activate_skill" : "activate_skill";
    const delta = current.some(message => message.role === "tool") || !wire.tools?.some(tool => tool.function.name === toolName)
      ? { role: "assistant", content: "Skill review complete." }
      : { role: "assistant", tool_calls: [{ index: 0, id: `call-${requests.length}`, type: "function", function: { name: toolName, arguments: JSON.stringify(useMcp ? { message: "Selected server check" } : desiredSkill.startsWith("project:") ? { rootId: "project", name: desiredSkill.slice(8) } : { name: desiredSkill }) } }] };
    res.writeHead(200, { "content-type": "text/event-stream" });
    res.end(`data: ${JSON.stringify({ choices: [{ delta, finish_reason: "tool_calls" in delta ? "tool_calls" : "stop" }] })}\n\ndata: [DONE]\n\n`);
  });
  await new Promise<void>(resolve => provider.listen(0, "127.0.0.1", resolve));
  const address = provider.address(); if (!address || typeof address === "string") throw new Error();
  const mcp = createServer(async (req, res) => {
    if (req.method !== "POST") { req.resume(); res.writeHead(405); res.end(); return; }
    let raw = ""; for await (const chunk of req) raw += chunk;
    const message = JSON.parse(raw);
    if (message.id === undefined) { res.writeHead(202); res.end(); return; }
    let result: unknown;
    if (message.method === "initialize") result = { protocolVersion: "2025-03-26", capabilities: { tools: {} }, serverInfo: { name: "selection", version: "1" } };
    else if (message.method === "tools/list") result = { tools: [{ name: "echo", inputSchema: { type: "object", properties: { message: { type: "string" } }, required: ["message"] }, annotations: { readOnlyHint: true, idempotentHint: true, openWorldHint: false } }] };
    else if (message.method === "tools/call") { mcpCalls++; result = { content: [{ type: "text", text: "Selected server replied" }] }; }
    else { res.writeHead(400); res.end(); return; }
    res.writeHead(200, { "content-type": "application/json" }); res.end(JSON.stringify({ jsonrpc: "2.0", id: message.id, result }));
  });
  await new Promise<void>(resolve => mcp.listen(0, "127.0.0.1", resolve));
  const mcpAddress = mcp.address(); if (!mcpAddress || typeof mcpAddress === "string") throw new Error();
  const started = await startWorkspaceAssistantHostInternal({
    storage: { kind: "store-dir", storeDir: join(directory, "store"), mode: "persistent" },
    serviceBin: join(import.meta.dirname, "../../../target/debug/wanex-system-service"),
    workspace: { hostId: "skill-test", initialRoots: [{ id: "project", path: project }], selectDirectory: async () => project },
    secretResolver: new SecretResolver([new EnvSecretProvider({ WANEX_SKILL_TEST: "local-only" })]),
    modelEndpoint: { id: "skill-fixture", connection: { id: "fixture", providerId: "openai-compatible", baseUrl: `http://127.0.0.1:${address.port}/v1`, secretRef: "env://WANEX_SKILL_TEST" }, protocol: { id: "openai-chat-completions" }, model: { id: "fixture", operations: ["conversation"], inputModalities: ["text"], outputModalities: ["text"], features: ["tool_calling"], catalog: { source: "custom", catalogId: "skill-test", revision: "1" } } },
  });
  const host = createAssistantHostHandle(started), library = started.skillLibrary!;
  const imported = async (name: string) => {
    const preview = await library.preview({ files: [{ path: "SKILL.md", content: Buffer.from(`---\nname: ${name}\ndescription: Check ${name}\n---\nExecute ${name}-private-instruction.\n`).toString("base64") }] });
    expect(await library.import({ token: preview.token, expectedRevision: null })).toEqual({ kind: "skill.saved" });
    return (await library.list()).skills.find(skill => skill.name === name)!;
  };
  const settled = async (sessionId: string) => {
    await expect.poll(async () => (await started.runtime.storage.listSessionTurns({ sessionId, limit: 1 }))[0]?.state, { timeout: 15000 }).toBe("succeeded");
    return (await started.runtime.storage.listSessionTurns({ sessionId, limit: 1 }))[0]!;
  };
  try {
    const picked = (await host.shell.groupFolders.pick()).folder!;
    const personal = await imported("personal-check");
    await mkdir(join(project, ".agents/skills/project-check"), { recursive: true });
    await writeFile(join(project, ".agents/skills/project-check/SKILL.md"), "---\nname: project-check\ndescription: Check the project\n---\nExecute project-check-private-instruction.\n");
    const folderSkill = (await library.list()).skills.find(skill => skill.scope === "folder")!;
    hold = true;
    await host.shell.submitConversationOperation({ sessionId: "personal", text: "Activate the personal skill." });
    await expect.poll(() => requests.length).toBe(1);
    expect(JSON.stringify(requests[0])).toContain("personal-check");
    expect(JSON.stringify(requests[0])).not.toContain("project-check");
    await library.setEnabled({ id: personal.id, expectedRevision: personal.revision, enabled: false });
    hold = false; release();
    const first = await settled("personal");
    expect((await started.runtime.storage.listToolExecutions({ turnId: first.id })).map(tool => tool.state)).toEqual(["succeeded"]);
    expect(JSON.stringify(requests.at(-1))).toContain("personal-check-private-instruction");
    const before = requests.length;
    await host.shell.submitConversationOperation({ sessionId: "no-skills", text: "No project selected." });
    await settled("no-skills");
    expect(JSON.stringify(requests[before])).not.toContain("personal-check");
    expect(JSON.stringify(requests[before])).not.toContain("project-check");
    await started.runtime.storage.createSession({ id: "project-selected", kind: "agent" });
    await host.workspace!.setContext({ sessionId: "project-selected", expectedRevision: null, context: { rootIds: ["project"], cwd: await realpath(project) } });
    desiredSkill = "project:project-check";
    const projectStart = requests.length;
    await host.shell.submitConversationOperation({ sessionId: "project-selected", text: "Activate this project's skill." });
    const admitted = await settled("project-selected");
    expect(JSON.stringify(requests[projectStart])).toContain("project-check");
    expect((await started.runtime.storage.listToolExecutions({ turnId: admitted.id })).map(tool => tool.state)).toEqual(["succeeded"]);
    expect(JSON.stringify(requests.at(-1))).toContain("project-check-private-instruction");
    await host.shell.assistants.save({ id: "asst_none", expectedRevision: null, archived: false, definition: { name: "No skills", description: "", identity: "", workingRules: "", access: "read_only", skills: { mode: "selected", ids: [] }, mcpServerIds: [] } });
    const composer = library.composer!.bind(library);
    expect((await composer({ assistantId: null })).skills).toEqual([]);
    expect((await composer({ sessionId: "project-selected", assistantId: "asst_none" })).skills).toEqual([]);
    const catalog = await composer({ sessionId: "project-selected", assistantId: null });
    expect(catalog.skills.map(item => item.id)).toEqual([folderSkill.id]);
    const selectedSkill = catalog.skills[0]!;
    const wireStart = requests.length;
    await host.shell.submitConversationOperation({ sessionId: "project-selected", assistantId: null,
      text: "Explicitly review the project.", skill: { id: selectedSkill.id, hash: selectedSkill.hash } });
    await settled("project-selected");
    expect(JSON.stringify(requests[wireStart]?.messages.filter(m => m.role === "system"))).toContain("project-check-private-instruction");
    const beforeStale = requests.length;
    await expect(host.shell.submitConversationOperation({ sessionId: "project-selected", assistantId: null,
      text: "Stale version", skill: { id: selectedSkill.id, hash: "f".repeat(64) } })).rejects.toThrow();
    expect(requests.length).toBe(beforeStale);
    const server = await host.mcpSettings.saveServer({ serverId: "selected-tools", label: "Selected tools", expectedRevision: null, enabled: true, connectTimeoutMs: 3000, requestTimeoutMs: 3000, transport: { kind: "streamable_http", url: `http://127.0.0.1:${mcpAddress.port}/mcp`, headers: [] } });
    expect(server.kind).toBe("applied");
    useMcp = true;
    const selectedStart = requests.length;
    await host.shell.submitConversationOperation({ sessionId: "project-selected", text: "Use the restricted assistant.", assistantId: "asst_none" });
    await settled("project-selected");
    const last = requests[selectedStart]!;
    expect(last.tools?.some(tool => tool.function.name === "activate_skill")).toBe(false);
    expect(last.tools?.some(tool => tool.function.name === "selected-tools__echo")).toBe(false);
    expect(mcpCalls).toBe(0);
    await host.shell.assistants.save({ id: "asst_mcp", expectedRevision: null, archived: false, definition: { name: "Selected tools", description: "", identity: "", workingRules: "", access: "read_only", skills: { mode: "selected", ids: [] }, mcpServerIds: ["selected-tools"] } });
    await host.shell.submitConversationOperation({ sessionId: "mcp-selected", text: "Use the selected tool server.", assistantId: "asst_mcp" });
    const mcpTurn = await settled("mcp-selected");
    expect((await started.runtime.storage.listToolExecutions({ turnId: mcpTurn.id })).map(tool => tool.state)).toEqual(["succeeded"]);
    expect(mcpCalls).toBe(1);
    // Prior messages are truthful history; the new system catalog excludes the skill.
    expect(JSON.stringify(last.messages.filter(message => message.role === "system"))).not.toContain("project-check");
    await expect(library.remove({ id: folderSkill.id, expectedRevision: folderSkill.revision })).rejects.toThrow("unavailable");
    await expect(library.remove({ id: folderSkill.id, folderId: picked.id, expectedRevision: folderSkill.revision })).rejects.toThrow("read-only");
    expect((await library.setEnabled({ id: folderSkill.id, folderId: picked.id, expectedRevision: folderSkill.revision, enabled: false })).kind).toBe("skill.saved");
  } finally { release(); await host.close(); mcp.closeAllConnections(); await new Promise<void>(resolve => mcp.close(() => resolve())); provider.closeAllConnections(); await new Promise<void>(resolve => provider.close(() => resolve())); await rm(directory, { recursive: true, force: true }); }
});
