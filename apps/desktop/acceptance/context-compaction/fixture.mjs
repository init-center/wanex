import assert from "node:assert/strict";
import { createServer } from "node:http";

/** Controlled fault injection, no live model or external connection. */
export async function compactionFixture(credential) {
  const requests = [], failures = [], summaries = [];
  let release = () => {}, held, mode = "truncated", ordinary = 0, discoveries = 0;
  const server = createServer(async (request, response) => {
    try {
      assert.equal(request.headers.authorization, `Bearer ${credential}`);
      if (request.method === "GET" && request.url === "/v1/models") {
        discoveries++;
        response.writeHead(200, {"content-type":"application/json"}).end(JSON.stringify({data:[{id:"compaction-fixture"}]})); return;
      }
      assert.equal(request.method,"POST"); assert.equal(request.url,"/v1/chat/completions");
      const chunks=[]; for await (const chunk of request) chunks.push(chunk);
      const body=JSON.parse(Buffer.concat(chunks).toString("utf8")); requests.push(body);
      assert.equal(body.model,"compaction-fixture");
      const summary = body.messages.some(message => message.role === "user" && typeof message.content === "string" && message.content.startsWith("[Quoted conversation source]"));
      let delta, finish="stop";
      if (summary) {
        summaries.push(body);
        assert.equal(body.tools,undefined); assert.equal(body.tool_choice,undefined);
        assert.equal(body.messages.length,2);
        if (mode === "truncated") { assert.equal(body.max_tokens,16384); finish="length"; delta={reasoning_content:"Controlled incomplete summary"}; mode="held"; held=new Promise(resolve=>{release=resolve;}); }
        else {
          assert.equal(body.max_tokens,mode === "held" ? 32768 : 16384);
          if (held) await held;
          if (response.destroyed) return;
          delta={content:"## Goal\nKeep the recorded history and current decisions.\n## Progress\nEarlier records are complete.\n## Open Work\nContinue with the latest user request."};
        }
      } else {
        ordinary++;
        assert.equal(body.max_tokens,32768);
        const text=ordinary <=3 || ordinary >=6 ? "Recorded historical detail. ".repeat(1600) : `Recent turn ${ordinary} complete.`;
        delta={content:`Completed: ${body.messages.findLast(message=>message.role==="user").content}. ${text}`};
      }
      response.writeHead(200,{"content-type":"text/event-stream"});
      response.end(`data: ${JSON.stringify({choices:[{index:0,delta,finish_reason:null}]})}\n\ndata: ${JSON.stringify({choices:[{index:0,delta:{},finish_reason:finish}],usage:{prompt_tokens:40000,completion_tokens:finish==="length"?16384:300,total_tokens:finish==="length"?56384:40300}})}\n\ndata: [DONE]\n\n`);
    } catch(error) { failures.push(error.stack); if(!response.headersSent) response.writeHead(500); response.end("controlled compaction fixture rejected request"); }
  });
  await new Promise(resolve=>server.listen(0,"127.0.0.1",resolve));
  return {requests,summaries,failures,get discoveries(){return discoveries;},url:`http://127.0.0.1:${server.address().port}/v1`,release(){release();held=undefined;mode="normal";},hold(){mode="normal";held=new Promise(resolve=>{release=resolve;});},async close(){release();server.closeAllConnections();await new Promise(resolve=>server.close(resolve));}};
}
