import assert from "node:assert/strict";
import { createServer } from "node:http";
export const fileName = "广西14市天气报告.md";
export const documentText = "# 天气报告\n\n这是交付时保存的版本。\n\n| 城市 | 天气 |\n| --- | --- |\n| 南宁 | 晴 |\n| 桂林 | 多云 |\n";
export const prompt = "用脚本生成一份 Markdown 天气报告，并交付文件。";
export const answer = "报告已生成。";
export async function deliveryFixture(credential) {
  const requests = [], actions = [], failures = []; let discoveries = 0;
  let finishAnswer;
  const answerReleased = new Promise(resolve => { finishAnswer = resolve; });
  const server = createServer(async (request, response) => {
    try {
      assert.equal(request.headers.authorization, `Bearer ${credential}`);
      if (request.method === "GET" && request.url === "/v1/models") {
        discoveries++; response.writeHead(200, { "content-type": "application/json" }).end(JSON.stringify({ data: [{ id: "delivery-fixture-model" }] })); return;
      }
      assert.equal(request.method, "POST"); assert.equal(request.url, "/v1/chat/completions");
      const chunks = []; for await (const chunk of request) chunks.push(chunk);
      const body = JSON.parse(Buffer.concat(chunks).toString("utf8")); requests.push(body);
      assert.equal(body.model, "delivery-fixture-model"); assert.ok(requests.length <= 4);
      assert.equal(body.messages.findLast(message => message.role === "user")?.content, prompt);
      const line = body.messages.filter(message => message.role === "system").flatMap(message => String(message.content).split("\n")).find(line => line.startsWith('{"platform":'));
      const rootId = JSON.parse(line).workspace.defaultWorkspace.rootId;
      const results = body.messages.filter(message => message.role === "tool");
      const call = (name, input) => {
        assert.ok(body.tools.some(tool => tool.function.name === name)); actions.push(name);
        return { tool_calls: [{ index: 0, id: `delivery_${actions.length}`, type: "function", function: { name, arguments: JSON.stringify(input) } }] };
      };
      let delta;
      if (!results.length) delta = call("workspace_apply_changeset", { changes: [{ rootId, path: "generate_report.py", kind: "create", targetText: `from pathlib import Path\nPath(${JSON.stringify(fileName)}).write_text(${JSON.stringify(documentText)}, encoding="utf-8")\nPath("raw.json").write_text('{"cities":2}')\n` }] });
      else if (results.length === 1) {
        const result = JSON.parse(results[0].content).find(part => part.type === "json").value;
        assert.ok(result.roots.every(root => root.outcome === "succeeded"));
        delta = call("workspace_exec", { rootId, program: "python3", args: ["generate_report.py"] });
      } else if (results.length === 2) {
        const result = JSON.parse(results[1].content).find(part => part.type === "json").value;
        assert.equal(result.exitCode, 0); delta = call("workspace_present_files", { files: [{ rootId, path: fileName }] });
      } else {
        assert.equal(results.length, 3);
        const resource = JSON.parse(results[2].content).find(part => part.type === "resource");
        assert.equal(resource.mediaType, "text/markdown"); assert.equal(resource.sizeBytes, Buffer.byteLength(documentText));
        delta = { content: answer };
      }
      response.writeHead(200, { "content-type": "text/event-stream" });
      const event = value => `data: ${JSON.stringify(value)}\n\n`;
      response.write(event({ choices: [{ index: 0, delta, finish_reason: null }] }));
      if (!delta.tool_calls) await answerReleased;
      response.end(event({ choices: [{ index: 0, delta: {}, finish_reason: delta.tool_calls ? "tool_calls" : "stop" }], usage: { prompt_tokens: 100, completion_tokens: 60, total_tokens: 160 } }) + "data: [DONE]\n\n");
    } catch (error) { failures.push(error.stack); if (!response.headersSent) response.writeHead(500); response.end("Controlled delivery fixture rejected incorrect request"); }
  });
  await new Promise(resolve => server.listen(0, "127.0.0.1", resolve));
  return { requests, actions, failures, finishAnswer, get discoveries() { return discoveries; }, url: `http://127.0.0.1:${server.address().port}/v1`, async close() { finishAnswer(); server.closeAllConnections(); await new Promise(resolve => server.close(resolve)); } };
}
