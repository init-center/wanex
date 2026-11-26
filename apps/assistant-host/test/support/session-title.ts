import type { ServerResponse } from "node:http";

/** Serve auxiliary naming separately so scripted agent fixtures keep their exact execution sequence. */
export function handleSessionTitleRequest(body: unknown, response: ServerResponse): boolean {
  if (!JSON.stringify(body).includes("Name the user's conversation from their request.")) return false;
  response.writeHead(200, { "content-type": "text/event-stream" });
  response.end(sessionTitleStream(body));
  return true;
}

export function sessionTitleStream(body: unknown, title = "测试会话"): string {
  const text = JSON.stringify({ title });
  if (body && typeof body === "object" && "contents" in body) {
    return `data: ${JSON.stringify({ candidates: [{ content: { role: "model", parts: [{ text }] }, finishReason: "STOP" }] })}\n\n`;
  }
  if (body && typeof body === "object" && "system" in body) {
    return [
      { type: "message_start", message: { id: "msg_title_fixture", type: "message", role: "assistant", content: [] } },
      { type: "content_block_start", index: 0, content_block: { type: "text", text: "" } },
      { type: "content_block_delta", index: 0, delta: { type: "text_delta", text } },
      { type: "content_block_stop", index: 0 },
      { type: "message_delta", delta: { stop_reason: "end_turn" } },
      { type: "message_stop" },
    ].map(event => `data: ${JSON.stringify(event)}\n\n`).join("");
  }
  return `data: ${JSON.stringify({ choices: [{ delta: { content: text }, finish_reason: "stop" }] })}\n\ndata: [DONE]\n\n`;
}
