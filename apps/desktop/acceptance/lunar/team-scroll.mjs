import assert from "node:assert/strict";
import { readFile, writeFile, mkdir } from "node:fs/promises";
import { stripTypeScriptTypes } from "node:module";
import { createServer } from "node:http";
import { resolve, join } from "node:path";
import { chromium } from "@playwright/test";
import { buildBrowser } from "../../../../scripts/toolchain/browser-build.mjs";
import { sendHtml, sendCss, sendJavascript } from "../../../assistant-host/src/web-host/response.ts";

const root = process.cwd();
const out = resolve(process.argv[2] ?? "target/1999-team-scroll/browser");
await mkdir(out, { recursive: true });
const source = await readFile("packages/assistant-ui/test/client-renderer.test.tsx", "utf8");
const base = source.slice(source.indexOf("function baseSnapshot()"), source.indexOf("\nfunction scheduleSnapshot()"));
const team = source.slice(source.indexOf("function teamSnapshot("), source.indexOf("\nfunction commandPaletteSnapshot()"));
const assistants = ["reviewer", "writer"].map(name => ({ id: `asst_${name}`, name, revision: 1, description: "", identity: "", workingRules: "", avatarId: "pearl", access: "workspace", archived: false, updatedAt: 1 }));
const initial = new Function(stripTypeScriptTypes(base + "\nconst teamAssistants = " + JSON.stringify(assistants) + ";\n" + team) + ";return teamSnapshot({secondAgent:true});")();
const template = initial.team.page.messages[1];
initial.team.page.messages = Array.from({ length: 24 }, (_, index) => ({
  ...template, messageId: `reply-${index}`, createdAt: index + 10, updatedAt: index + 10,
  content: [{ type: "text", partId: `part-${index}`, text: `Reply ${index}. ` + "Group conversation history remains readable while assistants respond. ".repeat(4) }],
}));
initial.team.page.rounds = []; initial.team.page.deliveries = [];
await buildBrowser({ root, entry: join(root, "apps/desktop/acceptance/lunar/entry.tsx"), outDir: out, fileName: "app.js", format: "es" });
const script = await readFile(join(out, "app.js"), "utf8"), css = await readFile(join(out, "app.css"), "utf8");
let served = initial;
const server = createServer((req, res) => {
  if (req.url === "/app.js") return sendJavascript(res, script);
  if (req.url === "/app.css") return sendCss(res, css);
  if (["/fixture.json", "/assistants.json", "/resources.json"].includes(req.url)) {
    res.setHeader("Content-Type", "application/json");
    return res.end(JSON.stringify(req.url === "/fixture.json" ? served : req.url === "/assistants.json" ? assistants : {}));
  }
  sendHtml(res, '<!doctype html><html><head><meta name="viewport" content="width=device-width,initial-scale=1"><link rel="stylesheet" href="/app.css"></head><body><div id="app"></div><script type="module" src="/app.js"></script></body></html>');
});
await new Promise(done => server.listen(0, "127.0.0.1", done));
const browser = await chromium.launch({ headless: true, channel: "chrome" });
const evidence = [];
try {
  for (const width of [1440, 768, 390]) for (const theme of ["light", "dark"]) {
    served = structuredClone(initial);
    served.status.value.state.preferences = { language: "en", theme, density: "comfortable" };
    served.view.theme = theme;
    let current = served;
    const page = await browser.newPage({ viewport: { width, height: 850 }, reducedMotion: "reduce" });
    page.setDefaultTimeout(10000);
    const errors = []; page.on("pageerror", error => errors.push(error.message));
    await page.goto(`http://127.0.0.1:${server.address().port}`);
    const viewport = page.locator("[data-ui-team-timeline]");
    await viewport.waitFor();
    const geometry = await viewport.evaluate(node => {
      const v = node.getBoundingClientRect(), c = document.querySelector("[data-ui-team-composer-dock]").getBoundingClientRect();
      return { overflow: getComputedStyle(node).overflowY, bottom: v.bottom, composerTop: c.top, height: node.clientHeight, total: node.scrollHeight };
    });
    assert.match(geometry.overflow, /auto|scroll/, "group messages need an actual scroll viewport");
    assert.ok(geometry.height > 100 && geometry.total > geometry.height);
    assert.ok(geometry.bottom <= geometry.composerTop + 1, "composer must not cover the viewport");
    const bottom = () => page.waitForFunction(() => { const n = document.querySelector("[data-ui-team-timeline]"); return n.scrollTop > 0 && Math.abs(n.scrollHeight - n.clientHeight - n.scrollTop) <= 2; }).catch(async error => {
      console.error(JSON.stringify({ width, theme, geometry: await viewport.evaluate(n => ({ top: n.scrollTop, height: n.scrollHeight, client: n.clientHeight, body: document.body.scrollTop, ancestor: n.parentElement.scrollTop, trace: window.__teamScrollTrace })), jump: await page.getByRole("button", { name: "Jump to latest", exact: true }).count() }));
      await page.screenshot({ path: join(out, "failure.png") });
      throw error;
    });
    await bottom();
    if (theme === "light" && width !== 768) {
      const fixture = structuredClone(current);
      const sourceId = fixture.team.page.messages.at(-1).messageId;
      const active = source.slice(source.indexOf("function runningSnapshot()"), source.indexOf("function pendingFollowUpSnapshot("));
      const conversation = new Function(stripTypeScriptTypes(base + active) + ";return runningSnapshot().conversation;")();
      const speaking = ["participant_reviewer", "participant_specialist"].map((participantId, index) => ({
        participantId, sourceMessageId: sourceId, turnId: `count-turn-${index}`, conversation,
      }));
      const deliveries = speaking.map((member, index) => ({
        sourceMessageId: sourceId, roundId: "count", deliveryId: `count-${index}`, participantId: member.participantId,
        status: "responding", createdAt: 60, updatedAt: 60,
      }));
      const replies = speaking.map((member, index) => ({
        ...template, messageId: `count-reply-${index}`, parentMessageId: sourceId, authorParticipantId: member.participantId,
        createdAt: 70 + index, content: [{ type: "text", partId: "answer", text: `Count ${index + 1}` }],
      }));
      const publish = async () => {
        fixture.view.team = fixture.team;
        await page.evaluate(next => window.__lunarPublishSnapshot(next), fixture);
      };
      fixture.team.page.deliveries = deliveries;
      // Independent members may start and settle in reverse order.
      fixture.team.page.messages.at(-1).discussionStyle = "independent";
      fixture.team.work = [speaking[1]];
      await publish();
      const second = page.locator('[data-ui-team-turn="count-turn-1"]').locator("xpath=ancestor::article[1]");
      await second.waitFor();
      assert.ok(await second.evaluate(n => n.previousElementSibling?.matches("[data-ui-team-reply]")));
      Object.assign(deliveries[1], { status: "replied", replyMessageId: replies[1].messageId });
      fixture.team.page.messages.push(replies[1]);
      fixture.team.work = [{ ...speaking[1], replyMessageId: replies[1].messageId }];
      await publish();
      await page.getByText("Count 2", { exact: true }).waitFor();
      await second.evaluate(n => { window.independentSecond = n; });
      fixture.team.work.push(speaking[0]);
      await publish();
      await page.locator('[data-ui-team-turn="count-turn-0"]').waitFor();
      assert.ok(await second.evaluate(n => n === window.independentSecond &&
        n.previousElementSibling?.querySelector('[data-ui-team-turn="count-turn-0"]')));

      fixture.team.page.messages.pop();
      fixture.team.page.messages.at(-1).discussionStyle = "sequential";
      delete deliveries[1].replyMessageId;
      deliveries[1].status = "waiting";
      fixture.team.work = [speaking[0]];
      await publish();
      const slots = page.locator("[data-ui-team-reply]").filter({ has: page.locator('[data-ui-team-turn^="count-turn-"]') });
      await slots.first().waitFor();
      await slots.first().evaluate(node => { window.firstCountRow = node; });
      Object.assign(deliveries[0], { status: "replied", replyMessageId: replies[0].messageId });
      fixture.team.page.messages.push(replies[0]);
      deliveries[1].status = "responding";
      fixture.team.work = [speaking[1], { ...speaking[0], replyMessageId: replies[0].messageId }];
      await publish();
      await page.getByText("Count 1", { exact: true }).waitFor();
      assert.deepEqual(await slots.evaluateAll(nodes => nodes.map(n => n.querySelector("[data-ui-team-turn]").dataset.uiTeamTurn)), ["count-turn-0", "count-turn-1"]);
      assert.ok(await slots.first().evaluate(node => node === window.firstCountRow));
      await slots.last().evaluate(node => { window.secondCountRow = node; });
      Object.assign(deliveries[1], { status: "replied", replyMessageId: replies[1].messageId });
      fixture.team.work[0].replyMessageId = replies[1].messageId;
      fixture.team.page.messages.splice(-1, 0, replies[1]);
      await publish();
      await page.getByText("Count 2", { exact: true }).waitFor();
      assert.ok(await slots.last().evaluate(node => node === window.secondCountRow));
      assert.ok((await slots.first().textContent()).includes("Count 1"));
      await bottom();

      const anchor = page.getByText(/^Reply 10\. /u);
      await anchor.evaluate(n => n.scrollIntoView({ block: "center" }));
      await page.getByRole("button", { name: "Jump to latest", exact: true }).waitFor();
      const anchorTop = (await anchor.boundingBox()).y;
      fixture.team.page.messages[2].content[0].text += " Earlier member streamed additional content.".repeat(60);
      await publish();
      await page.getByText(/Earlier member streamed additional content/u).waitFor({ state: "attached" });
      await page.evaluate(() => new Promise(done => requestAnimationFrame(() => requestAnimationFrame(done))));
      assert.ok(Math.abs((await anchor.boundingBox()).y - anchorTop) < 2, "streaming above the reader must preserve visible text");
      await page.evaluate(next => window.__lunarPublishSnapshot(next), current);
      await page.getByRole("button", { name: "Jump to latest", exact: true }).click();
      await bottom();
    }
    assert.equal(await page.locator("[data-ui-team-main] [data-ui-scrollbar]").count(), 1);
    await viewport.hover(); await page.mouse.wheel(0, -450);
    const jump = page.getByRole("button", { name: "Jump to latest", exact: true });
    await jump.waitFor();
    await page.waitForTimeout(150);
    const previous = await viewport.evaluate(n => n.scrollTop);
    const append = (text, author = "participant_reviewer") => {
      const next = structuredClone(current), index = next.team.page.messages.length;
      next.team.page.messages.push({ ...template, messageId: `new-${index}`, authorParticipantId: author, createdAt: index + 100, updatedAt: index + 100, content: [{ type: "text", partId: `new-part-${index}`, text }] });
      next.view.team = next.team; current = next; return next;
    };
    await page.evaluate(next => window.__lunarPublishSnapshot(next), append("Background reply while reading earlier messages."));
    await page.getByText("Background reply while reading earlier messages.", { exact: true }).waitFor();
    assert.ok(Math.abs(await viewport.evaluate(n => n.scrollTop) - previous) < 3, "new replies must preserve manual reading position");
    await jump.click(); await bottom();
    await viewport.focus(); await page.keyboard.press("Home");
    await jump.waitFor();
    await page.waitForFunction(() => document.querySelector("[data-ui-team-timeline]").scrollTop === 0);
    await jump.click(); await bottom();

    const input = page.locator('textarea[name="team-message"]');
    await viewport.evaluate(n => {
      window.__teamScrollTrace = [];
      window.__recordTeamScroll = label => window.__teamScrollTrace.push({ label, top: n.scrollTop, height: n.scrollHeight, client: n.clientHeight });
      n.addEventListener("scroll", () => window.__recordTeamScroll("scroll"));
      window.__recordTeamScroll("before-fill");
    });
    const submitted = append("Another group question", "participant_user");
    await page.evaluate(snapshot => window.__lunarRespondActions("submit-team-round", [{ ok: true, action: "submit-team-round", snapshot }]), submitted);
    await input.fill("Another group question");
    await page.evaluate(() => window.__recordTeamScroll("after-fill"));
    await input.press("Enter");
    await page.evaluate(() => window.__recordTeamScroll("after-send"));
    await page.waitForFunction(() => document.querySelector('textarea[name="team-message"]').value === "");
    await page.getByText("Another group question", { exact: true }).waitFor(); await bottom();
    await page.evaluate(next => window.__lunarPublishSnapshot(next), append("The new group reply is visible."));
    const reply = page.getByText("The new group reply is visible.", { exact: true });
    await reply.waitFor(); await bottom();
    const replyBox = await reply.boundingBox(), viewBox = await viewport.boundingBox();
    assert.ok(replyBox.y >= viewBox.y && replyBox.y + replyBox.height <= viewBox.y + viewBox.height + 1);
    const sent = await page.evaluate(() => window.__lunarActions.filter(action => action.type === "submit-team-round"));
    assert.equal(sent.length, 1); assert.equal(sent[0].input.text, "Another group question");
    assert.equal(sent[0].input.conversationId, "team_review");
    await viewport.focus(); await page.keyboard.press("Home");
    await page.waitForFunction(() => document.querySelector("[data-ui-team-timeline]").scrollTop === 0);
    await jump.waitFor();
    await page.evaluate(snapshot => window.__lunarRespondActions("submit-team-round", [{ ok: true, action: "submit-team-round", snapshot }]), append("Send while reading history", "participant_user"));
    await input.fill("Send while reading history"); await input.press("Enter");
    await page.getByText("Send while reading history", { exact: true }).waitFor(); await bottom();
    assert.equal(await page.evaluate(() => window.__lunarActions.filter(action => action.type === "submit-team-round").length), 2);
    await page.evaluate(snapshot => window.__lunarRespondActions("submit-team-round", [{ ok: false, action: "submit-team-round", snapshot, message: "Controlled admission failure" }]), current);
    await input.fill("Keep this draft"); await input.press("Enter");
    await page.locator("[data-ui-error]").getByText("Controlled admission failure").waitFor();
    assert.equal(await input.inputValue(), "Keep this draft");
    // A failed receipt and failed refresh share one localized owner; do not echo
    // the internal transport diagnostic in a banner and the composer as well.
    const failed = structuredClone(current);
    failed.status.value.state.preferences.language = "zh-CN";
    failed.team.state = "failed";
    failed.team.message = "surface transport returned an invalid response";
    failed.team.messageCode = "invalidResponse";
    failed.view.team = failed.team;
    failed.view.teamState = "failed";
    await page.evaluate(snapshot => window.__lunarRespondActions("submit-team-round", [{ ok: false, action: "submit-team-round", snapshot, message: snapshot.team.message }]), failed);
    await input.press("Enter");
    const notice = page.getByText("暂时无法读取群组消息", { exact: true });
    await notice.waitFor();
    assert.equal(await notice.count(), 1);
    assert.equal(await page.locator("[data-ui-error]").count(), 0);
    assert.equal(await page.getByText(failed.team.message, { exact: true }).count(), 0);
    assert.equal(await input.inputValue(), "Keep this draft");
    assert.equal(await input.isDisabled(), true);
    assert.equal(await page.locator('[data-ui-team-composer] button[type="submit"]').isDisabled(), true);
    await page.screenshot({ path: join(out, `${width}-${theme}-unavailable.png`) });
    // Reloading a valid page recovers the group without replaying the admission.
    await page.evaluate(snapshot => window.__lunarPublishSnapshot(snapshot), current);
    await page.waitForFunction(() => !document.querySelector('textarea[name="team-message"]').disabled);
    assert.equal(await input.inputValue(), "Keep this draft");
    assert.equal(await page.locator("[data-ui-error]").count(), 0);
    assert.equal(await page.evaluate(() => window.__lunarActions.filter(action => action.type === "submit-team-round").length), 4);
    assert.deepEqual(errors, []);
    await page.screenshot({ path: join(out, `${width}-${theme}.png`) });
    evidence.push({ width, theme, geometry, errors, acceptedSubmissions: 2, failedDraftPreserved: true, invalidResponseLocalizedOnce: true, reloadDoesNotReplay: true });
    await page.close();
  }
  served = structuredClone(initial);
  const recovery = structuredClone(served);
  recovery.status.value.state.preferences = { language: "zh-CN", theme: "light", density: "comfortable" };
  const sourceMessageId = recovery.team.page.messages[0].messageId;
  const participantId = "participant_reviewer";
  recovery.team.page.conversation.activeRound = true;
  const round = { roundId: "interrupted", sourceMessageId, status: "running", expected: 1, replied: 0, passed: 0, failed: 0, cancelled: 0, createdAt: 3, updatedAt: 4 };
  recovery.team.page.rounds = [round];
  const delivery = { deliveryId: "interrupted-delivery", sourceMessageId, roundId: round.roundId, participantId, status: "responding", createdAt: 3, updatedAt: 4 };
  recovery.team.page.deliveries = [delivery];
  const recoverySource = source.slice(source.indexOf("function recoverySnapshot("), source.indexOf("function streamingSnapshot("));
  const recoverySnapshot = new Function(stripTypeScriptTypes(recoverySource) + ";return recoverySnapshot;")();
  const member = recoverySnapshot(recovery).conversation;
  recovery.team.work = [{ participantId, sourceMessageId, turnId: "interrupted-turn", conversation: member }];
  recovery.view.team = recovery.team;
  served = recovery;
  const page = await browser.newPage({ viewport: { width: 768, height: 850 } });
  await page.goto(`http://127.0.0.1:${server.address().port}`);
  await page.locator('[data-ui-team-round-status="recovery_required"]').waitFor();
  const end = page.locator('[data-ui-recovery-decision="abandon_turn"]');
  await end.waitFor();
  assert.equal(await page.locator('[data-ui-recovery-decision="retry"]').count(), 0);
  assert.equal(await page.getByRole("button", { name: "停止本轮", exact: true }).count(), 0);
  await page.screenshot({ path: join(out, "group-recovery.png") });
  const settled = structuredClone(recovery);
  settled.team.page.conversation.activeRound = false;
  Object.assign(settled.team.page.rounds[0], { status: "failed", failed: 1, finishedAt: 5 });
  Object.assign(settled.team.page.deliveries[0], { status: "failed", finishedAt: 5 });
  settled.team.work = [];
  settled.view.team = settled.team;
  await page.evaluate(snapshot => window.__lunarRespondActions("resolve-conversation-recovery", [{ ok: true, action: "resolve-conversation-recovery", snapshot }]), settled);
  await end.click();
  const input = page.locator('textarea[name="team-message"]');
  const send = page.locator('[data-ui-team-composer] button[type="submit"]');
  await page.locator('[data-ui-team-round-status="failed"]').waitFor();
  await input.fill("下一条消息");
  assert.equal(await send.isEnabled(), true);
  const recoveryActions = await page.evaluate(() => window.__lunarActions);
  assert.equal(recoveryActions.filter(action => action.type === "resolve-conversation-recovery" && action.input.decision === "abandon_turn").length, 1);
  assert.equal(recoveryActions.filter(action => action.type === "submit-team-round").length, 0);
  await page.close();
  evidence.push({ recoveryReview: true, endRoundUnlocksComposer: true, noReplay: true });
  await writeFile(join(out, "evidence.json"), JSON.stringify(evidence, null, 2));
  console.log(`Group scroll/send acceptance: ${evidence.length} states passed`);
} finally { await browser.close(); await new Promise(done => server.close(done)); }
