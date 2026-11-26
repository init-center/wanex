import assert from "node:assert/strict";
import { createServer } from "node:http";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { _electron as electron, expect } from "@playwright/test";
import { buildNode } from "../../../../scripts/toolchain/node-build.mjs";
import { resolveWorkspaceElectronExecutable } from "../../scripts/electron-runtime.mjs";

const out = resolve(process.argv[2] ?? "target/public-query/desktop");
await mkdir(out, { recursive: true });
const fixtureModule = "\0wanex-public-query-acceptance";
await buildNode({
  entry: { main: "apps/desktop/acceptance/lunar/team-recovery-main.ts" },
  outDir: out, format: "cjs", target: "es2022", entryFileNames: "[name].cjs", external: ["electron"],
  plugins: [{
    name: "local-public-query-acceptance",
    resolveId(source, importer) {
      if (source === "./http.js" && importer?.endsWith("/src/public-query/tools.ts")) return fixtureModule;
    },
    load(id) {
      if (id !== fixtureModule) return;
      return [
        `export { PublicQueryError, publicUrl } from ${JSON.stringify(resolve("apps/assistant-host/src/public-query/http.ts"))};`,
        `export { publicQueryFixture as readPublicUrl, publicQueryFixture as readWeatherUrl } from ${JSON.stringify(resolve("apps/assistant-host/test/support/public-query.ts"))};`,
      ].join("\n");
    },
  }],
});
const store = await mkdtemp(join(tmpdir(), "wanex-public-query-proof-"));
const requests = [];
const errors = [];
const provider = createServer(async (request, response) => {
  let data = "";
  for await (const chunk of request) data += chunk;
  let finish = "stop";
  const reply = { role: "assistant" };
  if (data.includes("Name the user's conversation from their request.")) {
    reply.content = '{"title":"查询验收"}';
  } else {
    const { messages, tools } = JSON.parse(data);
    const history = JSON.stringify(messages);
    const user = messages.findLast(message => message.role === "user");
    const child = JSON.stringify(user).includes("Complete only this delegated read-only task");
    const toolResult = messages.findLast(message => message.role === "tool");
    requests.push({ child, toolNames: tools?.map(tool => tool.function.name) ?? [], result: toolResult?.content });
    const call = (name, input) => {
      reply.tool_calls = [{ index: 0, id: name + "-" + requests.length, type: "function",
        function: { name, arguments: JSON.stringify(input) } }];
      finish = "tool_calls";
    };
    if (JSON.stringify(user).includes("周末")) {
      const results = messages.slice(messages.lastIndexOf(user) + 1).filter(message => message.role === "tool");
      if (!results.length) {
        assert.ok(tools.find(tool => tool.function.name === "weather_forecast").function.parameters.properties.days);
        call("weather_forecast", { city: "深圳", countryCode: "CN", date: "weekend" });
      } else {
        assert.equal(results.length, 1);
        const result = JSON.stringify(results[0].content);
        for (const day of ["2026-11-21", "2026-11-22"]) assert.ok(result.includes(day));
        reply.content = "已查到深圳周末两天的预报。";
      }
    } else if (child && !toolResult) {
      const city = JSON.stringify(user).includes("深圳") ? "深圳" : "桂林";
      call("weather_forecast", { city, countryCode: "CN", date: "tomorrow" });
    } else if (child) {
      reply.content = history.includes('"timeout"') || history.includes('\\"timeout\\"')
        ? "桂林查询超时。" : "深圳预报最高 19°C。";
    } else if (!toolResult) {
      call("agent_delegate", { tasks: ["深圳", "桂林"].map(city => ({
        name: city, task: "查询" + city + "明天的天气", requiredTools: ["weather_forecast"],
      })) });
    } else {
      reply.content = "深圳最高 19°C。桂林暂未查到。";
    }
  }
  response.writeHead(200, { "content-type": "text/event-stream" });
  response.end(`data: ${JSON.stringify({ choices: [{ delta: reply, finish_reason: finish }] })}\n\ndata: [DONE]\n\n`);
});
await new Promise(done => provider.listen(0, "127.0.0.1", done));
let app;
try {
  const env = {
    ...process.env, HOME: store, WANEX_TEAM_RECOVERY_DIR: store, WANEX_TEAM_RECOVERY_SEED: "0",
    WANEX_TEAM_RECOVERY_SERVICE: resolve("target/debug/wanex-system-service"),
    WANEX_TEAM_RECOVERY_PROVIDER: `http://127.0.0.1:${provider.address().port}/v1`,
  };
  delete env.ELECTRON_RUN_AS_NODE;
  app = await electron.launch({ executablePath: resolveWorkspaceElectronExecutable(), args: [join(out, "main.cjs")], env, timeout: 30_000 });
  const page = await app.firstWindow();
  page.on("pageerror", error => errors.push(error.message));
  const input = page.locator('[data-ui-composer] textarea[name="text"]');
  await input.fill("让两个子代理分别查询深圳、桂林明天的天气");
  await input.press("Enter");
  await expect(page.getByText("深圳最高 19°C。桂林暂未查到。", { exact: true })).toBeVisible({ timeout: 30_000 });
  const regenerate = page.locator('[data-ui-action="regenerate-conversation"]');
  await expect(regenerate).toBeEnabled();
  const shenzhen = page.locator("[data-ui-child-task]").filter({ hasText: "深圳" });
  const guilin = page.locator("[data-ui-child-task]").filter({ hasText: "桂林" });
  await expect(shenzhen.getByText("已查到", { exact: true })).toBeVisible();
  await expect(guilin.getByText("查询超时", { exact: true })).toBeVisible();
  await guilin.getByRole("button").focus();
  await page.keyboard.press("Enter");
  await expect(guilin.locator("[data-ui-child-task-result]")).toBeVisible();
  for (const width of [1100, 390]) {
    await page.setViewportSize({ width, height: 800 });
    const bounds = await guilin.boundingBox();
    assert.ok(bounds && bounds.x >= 0 && bounds.x + bounds.width <= width);
    await page.screenshot({ path: join(out, `query-${width}.png`), animations: "disabled" });
  }
  const children = requests.filter(request => request.child);
  assert.equal(children.length, 4);
  for (const request of children) {
    assert.ok(request.toolNames.includes("weather_forecast"));
    assert.ok(!request.toolNames.includes("web_fetch"));
    assert.ok(!request.toolNames.includes("workspace_exec"));
  }
  await input.fill("查深圳周末的天气");
  await input.press("Enter");
  await expect(page.getByText("已查到深圳周末两天的预报。", { exact: true })).toBeVisible({ timeout: 30_000 });
  const processToggle = page.locator("[data-ui-process-summary] > button").last();
  if (await processToggle.getAttribute("aria-expanded") === "false") await processToggle.click();
  const weather = page.locator('[data-ui-tool="weather_forecast"]').filter({ hasText: "2026-11-21" });
  await expect(weather).toHaveCount(1);
  await expect(weather).toContainText("深圳 · 2026-11-21 – 2026-11-22");
  await expect(weather.locator('[data-ui-tool-action="weather"]')).toBeVisible();
  await weather.scrollIntoViewIfNeeded();
  await page.screenshot({ path: join(out, "weekend.png"), animations: "disabled" });
  await expect(regenerate).toBeEnabled();
  const beforeRetry = requests.length;
  await regenerate.click();
  await expect.poll(() => requests.length, { timeout: 30_000 }).toBe(beforeRetry + 2);
  await expect(regenerate).toBeEnabled();
  assert.equal(requests.filter(req => req.child).length, 4);
  assert.deepEqual(errors, []);
  assert.deepEqual(await app.evaluate(() => globalThis.__teamRecoveryEvidence), { shown: 0, focused: 0 });
  const childProcess = app.process();
  await app.close();
  app = undefined;
  assert.equal(childProcess.exitCode, 0);
  await writeFile(join(out, "evidence.json"), JSON.stringify({ passed: true, requests, errors, hidden: true }, null, 2));
  console.log("Hidden Electron verified the delegated outcomes and the single-call dated weekend forecast.");
} catch (error) {
  await writeFile(join(out, "failure.json"), JSON.stringify({ requests, errors }, null, 2));
  throw error;
} finally {
  await app?.close();
  provider.closeAllConnections();
  await new Promise(done => provider.close(done));
  await rm(store, { recursive: true, force: true });
}
