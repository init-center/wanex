import assert from "node:assert/strict";
import { createServer } from "node:http";
import { mkdir, mkdtemp, copyFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { _electron as electron, expect } from "@playwright/test";
import { buildNode } from "../../../../scripts/toolchain/node-build.mjs";
import { resolveWorkspaceElectronExecutable } from "../../scripts/electron-runtime.mjs";

const out = resolve(process.argv[2] ?? "target/core-tools/desktop");
await mkdir(out, { recursive: true });
await buildNode({
  entry: { main: "apps/desktop/acceptance/lunar/team-recovery-main.ts" },
  outDir: out, format: "cjs", entryFileNames: "[name].cjs", external: ["electron"],
});

const profile = await mkdtemp(join(tmpdir(), "wanex-core-tools-proof-"));
const requests = [];
const errors = [];
const files = ["reference.pdf", "report.docx", "metrics.xlsx"];
const steps = [
  { name: "workspace_find_files", arguments: { rootId: "fixtures", pattern: "*.txt" } },
  { name: "workspace_search_text", arguments: { rootId: "fixtures", query: "retryLimit" } },
  ...files.map(path => ({ name: "workspace_read_document", arguments: { rootId: "fixtures", path } })),
];
const provider = createServer(async (request, response) => {
  let data = "";
  for await (const chunk of request) data += chunk;
  let finish = "stop";
  const reply = { role: "assistant" };
  if (data.includes("Name the user's conversation from their request.")) {
    reply.content = '{"title":"工具验收"}';
  } else {
    const { messages, tools } = JSON.parse(data);
    const results = messages.filter(message => message.role === "tool");
    const next = steps[results.length];
    requests.push({ tools: tools?.map(tool => tool.function.name) ?? [], result: results.at(-1)?.content });
    if (next) {
      reply.tool_calls = [{
        index: 0, id: "tool-" + results.length, type: "function",
        function: { name: next.name, arguments: JSON.stringify(next.arguments) },
      }];
      finish = "tool_calls";
    } else {
      reply.content = "已经读到配置、PDF、Word 和 Excel。";
    }
  }
  response.writeHead(200, { "content-type": "text/event-stream" });
  response.end("data: " + JSON.stringify({ choices: [{ delta: reply, finish_reason: finish }] }) + "\n\ndata: [DONE]\n\n");
});
let app;
try {
  await mkdir(join(profile, "files"));
  await writeFile(join(profile, "files", "settings.txt"), "example\nretryLimit = 3\n");
  await Promise.all(files.map(file => copyFile(
    resolve("apps/assistant-host/test/fixtures/documents", file), join(profile, "files", file),
  )));
  await new Promise(done => provider.listen(0, "127.0.0.1", done));
  const env = {
    ...process.env, HOME: profile, WANEX_TEAM_RECOVERY_DIR: profile, WANEX_TEAM_RECOVERY_SEED: "0",
    WANEX_TOOL_FIXTURES: "1", WANEX_TEAM_RECOVERY_SERVICE: resolve("target/debug/wanex-system-service"),
    WANEX_TEAM_RECOVERY_PROVIDER: "http://127.0.0.1:" + provider.address().port + "/v1",
  };
  delete env.ELECTRON_RUN_AS_NODE;
  delete env.WANEX_TAVILY_API_KEY;
  app = await electron.launch({
    executablePath: resolveWorkspaceElectronExecutable(), args: [join(out, "main.cjs")], env, timeout: 30_000,
  });
  const page = await app.firstWindow();
  page.on("pageerror", error => errors.push(error.message));
  const input = page.locator('[data-ui-composer] textarea[name="text"]');
  await input.fill("查找配置，并读取授权文件夹里的 PDF、Word 和 Excel。");
  await input.press("Enter");
  await expect(page.getByText("已经读到配置、PDF、Word 和 Excel。", { exact: true })).toBeVisible({ timeout: 30_000 });
  assert.equal(requests.length, steps.length + 1);
  assert.ok(!requests[0].tools.includes("workspace_exec"));
  assert.ok(!requests[0].tools.includes("web_search"));
  for (const [index, value] of ["settings.txt", "retryLimit = 3", "Page one source", "Release notes", "深圳"].entries())
    assert.ok(JSON.stringify(requests[index + 1].result).includes(value), value);
  for (const width of [1100, 390]) {
    await page.setViewportSize({ width, height: 800 });
    const extent = await page.evaluate(() => document.documentElement.scrollWidth);
    assert.ok(extent <= width);
    await page.screenshot({ path: join(out, "core-tools-" + width + ".png"), animations: "disabled" });
  }
  assert.deepEqual(await app.evaluate(() => globalThis.__teamRecoveryEvidence), { shown: 0, focused: 0 });
  assert.deepEqual(errors, []);
  const childProcess = app.process();
  await app.close();
  app = undefined;
  assert.equal(childProcess.exitCode, 0);
  await writeFile(join(out, "evidence.json"), JSON.stringify({ passed: true, widths: [1100, 390], tools: steps.map(step => step.name), errors }, null, 2));
  console.log("Hidden Electron verified workspace search and PDF, Word and Excel reads.");
} finally {
  await app?.close();
  provider.closeAllConnections();
  if (provider.listening) await new Promise(done => provider.close(done));
  await rm(profile, { recursive: true, force: true });
}
