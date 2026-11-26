import assert from "node:assert/strict";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { _electron as electron, expect } from "@playwright/test";
import { buildNode } from "../../../../scripts/toolchain/node-build.mjs";
import { resolveWorkspaceElectronExecutable } from "../../scripts/electron-runtime.mjs";

const root = resolve(process.argv[2] ?? "target/2011-memory/desktop");
const semantic = Boolean(process.env.WANEX_MEMORY_PROOF_EMBEDDINGS && process.env.WANEX_MEMORY_PROOF_RERANK);
await mkdir(root, { recursive: true });
await buildNode({
  entry: { main: "apps/desktop/acceptance/lunar/team-recovery-main.ts" },
  outDir: root, format: "cjs", target: "es2022", entryFileNames: "[name].cjs", external: ["electron"],
});

const questions = {
  list: "给出你所知道的我的信息",
  hiking: "我这个年纪适合爬山吗",
  forgotten: "以我的年纪，徒步时要留意什么？",
  hikingWithoutMemory: "以我这个年纪适合徒步吗",
  topic: "上次为什么改那套发给用户的流程？",
  search: "我上次说的上海在哪里？",
  occupation: "你还记得我是做什么的吗？",
  laptop: "怎么买苹果电脑？",
  pullRequest: "按我一直用的格式写一份合并请求说明",
};
const profileMemory = "用户：1997 年出生，男性，职业是开发工程师。";
const releaseMemory = "改用增量发布，避免每次都重新下载整个安装包。";
const shanghaiMemory = "上海滨江附近有一条步道。";
const juiceMemory = "用户喜欢喝苹果汁。";
const pullRequestMemory = "提交 PR 时先写结论，再写验证步骤。";
const responses = {
  list: "已保存的个人记忆包括职业资料和饮品偏好。",
  hiking: "我看到了你保存的出生年份。",
  forgotten: "这轮没有可用的出生年份。",
  hikingWithoutMemory: "这轮没有可用的出生年份。",
  topic: "改用增量发布，免去重新下载整个安装包。",
  search: "你提到的是上海滨江的步道。",
  occupation: "你记过的职业是开发工程师。",
  laptop: "可以按尺寸和预算选择电脑。",
  pullRequest: "按你的习惯先写结论，再写验证步骤。",
};

const observed = [];
const provider = createServer(async (request, response) => {
  const chunks = [];
  for await (const chunk of request) chunks.push(Buffer.from(chunk));
  const { messages, tools } = JSON.parse(Buffer.concat(chunks).toString("utf8"));
  const system = messages.filter(message => message.role === "system").map(message => message.content).join("\n");
  let delta;
  if (system.includes("Name the user's conversation")) {
    delta = { role: "assistant", content: '{"title":"记忆查询"}' };
  } else {
    const user = JSON.stringify(messages.findLast(message => message.role === "user")?.content);
    const kind = Object.keys(questions).find(key => user.includes(questions[key]));
    if (!kind) {
      response.writeHead(400, { "content-type": "application/json" });
      response.end('{"error":{"message":"Unrecognized fixture query"}}');
      return;
    }
    const tool = messages.findLast(message => message.role === "tool");
    observed.push({
      kind, hasReadTool: Boolean(tools?.some(item => item.function.name === "read_memory")),
      profileAttached: system.includes(profileMemory), juiceAttached: system.includes(juiceMemory),
      pullRequestAttached: system.includes(pullRequestMemory),
      toolResult: tool ? JSON.parse(tool.content).find(part => part.type === "json")?.value : undefined,
    });
    const lookup = {
      list: { operation: "list" },
      occupation: { operation: "search", query: questions.occupation },
      topic: { operation: "topic", topic: "software_delivery" },
      search: { operation: "search", query: "上海" },
    }[kind];
    delta = lookup && !tool
      ? { role: "assistant", tool_calls: [{
          index: 0, id: "read_user_memory", type: "function",
          function: { name: "read_memory", arguments: JSON.stringify(lookup) },
        }] }
      : { role: "assistant", content: kind === "hiking" && !system.includes(profileMemory)
          ? "我需要先知道你的年龄。"
          : (kind === "hikingWithoutMemory" || kind === "forgotten") && system.includes(profileMemory)
            ? "关闭记忆后仍收到了出生年份。"
            : kind === "topic" && !observed.at(-1).toolResult?.records?.some(record => record.text === releaseMemory)
              ? "没有找到原来的发布决策。"
              : kind === "search" && !observed.at(-1).toolResult?.records?.some(record => record.text === shanghaiMemory)
                ? "没有找到上海的原文。"
                : responses[kind] };
  }
  response.writeHead(200, { "content-type": "text/event-stream" });
  response.end(`data: ${JSON.stringify({ choices: [{ delta, finish_reason: delta.tool_calls ? "tool_calls" : "stop" }] })}\n\ndata: [DONE]\n\n`);
});

const profile = await mkdtemp(join(tmpdir(), "wanex-memory-recall-"));
const errors = [];
let app;
try {
  await new Promise(done => provider.listen(0, "127.0.0.1", done));
  const env = {
    ...process.env, WANEX_TEAM_RECOVERY_DIR: profile, WANEX_TEAM_RECOVERY_SEED: "0",
    WANEX_TEAM_RECOVERY_SERVICE: resolve("target/debug/wanex-system-service"),
    WANEX_TEAM_RECOVERY_PROVIDER: `http://127.0.0.1:${provider.address().port}/v1`,
  };
  delete env.ELECTRON_RUN_AS_NODE;
  app = await electron.launch({ executablePath: resolveWorkspaceElectronExecutable(), args: [join(root, "main.cjs")], env, timeout: 30_000 });
  const page = await app.firstWindow();
  page.on("pageerror", error => errors.push(error.message));
  await page.locator('[data-ui-action="open-settings"]').click();
  await page.locator('[data-ui-settings-nav="memory"]').click();
  const add = page.locator("[data-ui-memory-add] textarea");
  for (const text of [profileMemory, juiceMemory, pullRequestMemory]) {
    await add.fill(text);
    await page.locator("[data-ui-memory-add] button").click();
    await expect(page.locator("[data-ui-memory-record]").filter({ hasText: text })).toBeVisible();
  }
  await page.locator('[data-ui-action="close-settings"]').click();
  async function openNew() {
    await page.locator('[data-ui-action="new-conversation"]').click();
    await expect(page.locator("[data-ui-empty-stage]")).toBeVisible();
  }
  async function submit(kind) {
    const input = page.locator('[data-ui-composer] textarea[name="text"]');
    await input.fill(questions[kind]);
    await page.getByRole("button", { name: "发送消息", exact: true }).click();
    await expect(page.getByText(responses[kind], { exact: true })).toBeVisible({ timeout: 20_000 });
  }

  await submit("list");
  const [first, listed] = observed;
  assert.equal(first.hasReadTool, true);
  assert.equal(listed.toolResult.status, "ok");
  assert.equal(listed.toolResult.total, 3);
  assert.deepEqual(new Set(listed.toolResult.records.map(record => record.text)), new Set([profileMemory, juiceMemory, pullRequestMemory]));
  if (!semantic) {
    async function openMemorySettings() {
      await page.locator('[data-ui-action="open-settings"]').click();
      await page.locator('[data-ui-settings-nav="memory"]').click();
    }
    await openMemorySettings();
    for (const text of ["蓝色文件夹放在书架上。", "门口有一个旧花盆。", "无关笔记：桌上有一盏灯。", releaseMemory, shanghaiMemory]) {
      await add.fill(text);
      await page.locator("[data-ui-memory-add] button").click();
      await expect(page.locator("[data-ui-memory-record]").filter({ hasText: text })).toBeVisible();
    }
    await page.locator('[data-ui-action="close-settings"]').click();
    const before = observed.length;
    await openNew();
    await submit("hiking");
    assert.equal(observed.length, before + 1);
    assert.equal(observed.at(-1).profileAttached, true);
    assert.equal(observed.at(-1).toolResult, undefined);
    for (const kind of ["topic", "search"]) {
      const beforeLookup = observed.length;
      await openNew();
      await submit(kind);
      assert.equal(observed.length, beforeLookup + 2);
      assert.equal(observed.at(-1).toolResult.status, "ok");
    }
    await openMemorySettings();
    const profileRow = page.locator("[data-ui-memory-record]").filter({ hasText: profileMemory });
    await profileRow.locator("[data-ui-memory-forget]").click();
    await page.locator('[data-ui-settings-confirm-action="memory-forget"]').click();
    await expect(profileRow).toHaveCount(0);
    await page.locator('[data-ui-action="close-settings"]').click();
    await openNew();
    await submit("forgotten");
    assert.equal(observed.at(-1).profileAttached, false);
    await openMemorySettings();
    const recall = page.locator('[data-ui-memory-preferences] input[role="switch"]').first();
    await expect(recall).toBeChecked();
    await recall.click();
    await expect(recall).not.toBeChecked();
    await page.locator('[data-ui-action="close-settings"]').click();
    await openNew();
    await submit("hikingWithoutMemory");
    assert.equal(observed.at(-1).profileAttached, false);
    assert.equal(observed.at(-1).hasReadTool, false);
  }
  if (semantic) {
    await openNew();
    await submit("occupation");
    let recall = observed.at(-1);
    assert.deepEqual(recall.toolResult.records.map(record => record.text), [profileMemory]);
    assert.equal(recall.juiceAttached, false);
    await openNew();
    await submit("laptop");
    recall = observed.at(-1);
    assert.equal(recall.juiceAttached, false);
    await openNew();
    await submit("pullRequest");
    assert.equal(observed.at(-1).pullRequestAttached, true);
  }
  for (const width of [1100, 390]) {
    await page.setViewportSize({ width, height: 800 });
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
    await page.screenshot({ path: join(root, `memory-${width}.png`), animations: "disabled" });
  }
  assert.deepEqual(await app.evaluate(() => globalThis.__teamRecoveryEvidence), { shown: 0, focused: 0 });
  assert.deepEqual(errors, []);
  const child = app.process();
  await app.close();
  app = undefined;
  assert.equal(child.exitCode, 0);
  await writeFile(join(root, "evidence.json"), JSON.stringify({
    passed: true, confirmedRead: true, semantic, queries: observed.map(({ toolResult, ...observation }) => observation), errors,
  }, null, 2));
  console.log(`Hidden Electron verified saved memory reads and ${semantic ? "configured semantic recall" : "bounded personal context, topic browsing, FTS5 and memory revocation"}.`);
} finally {
  await app?.close();
  provider.closeAllConnections();
  if (provider.listening) await new Promise(done => provider.close(done));
  await rm(profile, { recursive: true, force: true });
}
