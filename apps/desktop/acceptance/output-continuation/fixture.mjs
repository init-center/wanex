import assert from "node:assert/strict";
import { createServer } from "node:http";

export const planPrompt = "计划在会话工作目录创建 continuation-note.md，写入 original，然后汇报结果。";
export const autoPrompt = "继续测试长回答，不要操作文件。";
export const malformedPrompt = "写入恢复记录，然后完成交付。";
export const recoveredAnswer = "恢复记录已交付，先前的文件修改已保留。";
export const answer = "文件已创建，保留此前的修改，任务已完成。";
export const partialAnswer = "第一部分：已保留的回答。";
export const autoAnswer = "第二部分：自动续接完成。";
export const networkPrompt = "创建网络恢复记录，然后汇报。";
export const networkAnswer = "网络已恢复，记录只写入一次。";
export const exhaustionPrompt = "测试连接多次中断后的继续。";
export const exhaustionAnswer = "重试耗尽后已继续完成。";
export const cancelPrompt = "测试重连等待期间停止。";

/** Strict local fixture: unexpected calls fail instead of receiving generic success. */
export async function outputFixture(credential) {
  const requests = [], failures = [], actions = [];
  let discoveries = 0, limitCount = 0, automaticCount = 0, malformedCount = 0;
  let networkCount = 0, exhaustionCount = 0, cancelCount = 0, failedNetworkBody;
  let releaseNetwork;
  const networkReady = new Promise(resolve => { releaseNetwork = resolve; });
  const server = createServer(async (request, response) => {
    try {
      assert.equal(request.headers.authorization, `Bearer ${credential}`);
      if (request.method === "GET" && request.url === "/v1/models") {
        discoveries++;
        response.writeHead(200, { "content-type": "application/json" }).end(JSON.stringify({ data: [{ id: "output-fixture-model" }] }));
        return;
      }
      assert.equal(request.method, "POST"); assert.equal(request.url, "/v1/chat/completions");
      const chunks = []; for await (const chunk of request) chunks.push(chunk);
      const body = JSON.parse(Buffer.concat(chunks).toString("utf8")); requests.push(body);
      assert.equal(body.model, "output-fixture-model");
      assert.equal(body.max_tokens, 32768, "custom automatic route uses its documented fallback, not 4096");
      const lastUser = body.messages.findLast(message => message.role === "user")?.content;
      const results = body.messages.filter(message => message.role === "tool");
      const environment = body.messages.filter(message => message.role === "system")
        .flatMap(message => String(message.content).split("\n"))
        .find(line => line.startsWith('{"platform":'));
      const rootId = environment === undefined ? undefined : JSON.parse(environment).workspace.defaultWorkspace?.rootId;
      const data = result => JSON.parse(result.content).find(part => part.type === "json").value;
      const call = (name, input) => {
        assert.ok(body.tools.some(tool => tool.function.name === name));
        actions.push(name);
        return { tool_calls: [{ index: 0, id: `call_output_${actions.length}`, type: "function", function: { name, arguments: JSON.stringify(input) } }] };
      };
      let delta, finish = "stop";
      const planning = body.messages.some(message => message.role === "system" && String(message.content).includes("This turn is in conversational Plan mode"));
      if (planning) {
        assert.equal(lastUser, planPrompt);
        assert.equal(body.tools.some(tool => tool.function.name === "workspace_apply_changeset"), false);
        delta = { content: "<proposed_plan>\n# 创建记录文件\n\n1. 确认会话工作目录。\n2. 创建 continuation-note.md，内容为 original。\n3. 核对文件并汇报结果。\n</proposed_plan>" };
      } else if (body.messages.some(message => message.role === "user" && message.content === cancelPrompt)) {
        assert.equal(++cancelCount, 1, "stopping backoff must prevent the next request");
        response.writeHead(429, { "retry-after": "30" }).end("controlled rate limit"); return;
      } else if (body.messages.some(message => message.role === "user" && message.content === exhaustionPrompt)) {
        assert.ok(++exhaustionCount <= 7);
        if (exhaustionCount <= 6) {
          response.writeHead(200, { "content-type": "text/event-stream" });
          response.end(`data: ${JSON.stringify({ choices: [{ delta: { reasoning_content: "丢弃的残缺思考" }, finish_reason: null }] })}\n\n`);
          return;
        }
        assert.match(lastUser, /Continue the unfinished task using the conversation/);
        delta = { content: exhaustionAnswer };
      } else if (body.messages.some(message => message.role === "user" && message.content === networkPrompt)) {
        assert.ok(++networkCount <= 3);
        if (networkCount === 1) {
          delta = call("workspace_apply_changeset", { changes: [{ rootId, path: "network-note.md", kind: "create", targetText: "written once\n" }] });
        } else if (networkCount === 2) {
          failedNetworkBody = body;
          response.writeHead(200, { "content-type": "text/event-stream" });
          response.write(`data: ${JSON.stringify({ choices: [{ delta: { reasoning_content: "残缺工具参数不应执行", tool_calls: [{ index: 0, id: "never_execute_network", function: { name: "workspace_apply_changeset", arguments: '{"changes":' } }] }, finish_reason: null }] })}\n\n`);
          setTimeout(() => response.destroy(), 40); return;
        } else {
          assert.deepEqual(body, failedNetworkBody, "retry must preserve the request, completed effects and tool results");
          assert.ok(results.map(data).some(result => result.roots?.every(root => root.outcome === "succeeded")));
          assert.equal(JSON.stringify(body).includes("never_execute_network"), false);
          await networkReady;
          delta = { content: networkAnswer };
        }
      } else if (body.messages.some(message => message.role === "user" && message.content === malformedPrompt)) {
        malformedCount++;
        assert.ok(malformedCount <= 7);
        if (malformedCount === 1) {
          delta = call("workspace_apply_changeset", { changes: [{ path: "recovery-note.md", kind: "create", targetText: "preserved once\n" }] });
        } else if (malformedCount === 2) {
          const invalid = results.map(data).find(value => value.error === "invalid_tool_input");
          assert.ok(invalid, "missing authority must be a schema error, not permission denial");
          assert.match(invalid.reason, /\/changes\/0: required rootId/);
          assert.match(invalid.reason, /\/changes\/0: required grantId/);
          delta = call("workspace_apply_changeset", { changes: [{ rootId, path: "recovery-note.md", kind: "create", targetText: "preserved once\n" }] });
        } else if (malformedCount <= 5) {
          if (malformedCount > 3) assert.match(lastUser, /valid JSON object/);
          assert.ok(results.some(result => String(result.content).includes("succeeded")));
          delta = { reasoning_content: "已保留记录，正在准备交付。", tool_calls: [
            { index: 0, id: `sibling_${malformedCount}`, type: "function", function: { name: "workspace_apply_changeset", arguments: JSON.stringify({ changes: [{ rootId, path: "must-not-exist.md", kind: "create", targetText: "wrong" }] }) } },
            { index: 1, id: `invalid_${malformedCount}`, type: "function", function: { name: "workspace_read_text", arguments: '{"private":"do not persist",' } }
          ] };
        } else {
          assert.match(lastUser, /Continue the unfinished task using the conversation/);
          assert.equal(JSON.stringify(body.messages).includes("do not persist"), false);
          assert.equal(JSON.stringify(body.messages).includes('"id":"sibling_'), false);
          if (malformedCount === 6) delta = call("workspace_present_files", { files: [{ rootId, path: "recovery-note.md" }] });
          else delta = { content: recoveredAnswer };
        }
      } else if (body.messages.some(message => message.role === "user" && message.content === autoPrompt)) {
        automaticCount++;
        assert.ok(automaticCount <= 2);
        if (automaticCount === 1) { delta = { content: partialAnswer }; finish = "length"; }
        else { assert.match(lastUser, /preceding response reached its output limit/); delta = { content: autoAnswer }; }
      } else if (results.length === 0) {
        assert.ok(rootId);
        delta = call("workspace_list_directory", { rootId, path: "." });
      } else if (results.length === 1) {
        assert.ok(Array.isArray(data(results[0]).entries));
        assert.ok(rootId, "plan execution must have an admitted working directory");
        delta = call("workspace_apply_changeset", { changes: [{ rootId, path: "continuation-note.md", kind: "create", targetText: "original\n" }] });
      } else {
        assert.equal(results.length, 2);
        assert.ok(data(results[1]).roots.every(root => root.outcome === "succeeded"));
        if (limitCount < 3) {
          limitCount++;
          delta = { reasoning_content: `核对阶段 ${limitCount}：文件已写入，正在准备剩余答复。` };
          finish = "length";
        } else {
          assert.match(lastUser, /Continue the unfinished task using the conversation/);
          delta = { content: answer };
        }
      }
      if (delta.tool_calls) finish = "tool_calls";
      response.writeHead(200, { "content-type": "text/event-stream" });
      const event = value => `data: ${JSON.stringify(value)}\n\n`;
      response.end(event({ choices: [{ index: 0, delta, finish_reason: null }] }) +
        event({ choices: [{ index: 0, delta: {}, finish_reason: finish }], usage: { prompt_tokens: 100, completion_tokens: 5000, total_tokens: 5100 } }) + "data: [DONE]\n\n");
    } catch (error) {
      failures.push(error.stack);
      if (!response.headersSent) response.writeHead(500);
      response.end("controlled output fixture rejected incorrect request");
    }
  });
  await new Promise(resolve => server.listen(0, "127.0.0.1", resolve));
  return { requests, failures, actions, releaseNetwork: () => releaseNetwork(), get discoveries() { return discoveries; }, url: `http://127.0.0.1:${server.address().port}/v1`,
    async close() { server.closeAllConnections(); await new Promise(resolve => server.close(resolve)); } };
}
