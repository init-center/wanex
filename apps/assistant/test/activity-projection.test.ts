import { expect, it } from "vite-plus/test";
import { projectConversationTimelineParts } from "../src/conversation/timeline.js";

it("preserves call semantics when result presentation only supplies outcome, without exposing correlation IDs",()=>{
  const result = projectConversationTimelineParts("session-private",[
    {id:"source-private",turnId:"turn-private",parts:[{partId:"part-private",type:"tool_call",visibility:"default",toolName:"workspace_read_text",toolCallId:"call-private",executionState:"succeeded",activity:{call:{summary:"Read file",action:"read",targets:["README.md"]},result:{summary:"Read file",details:[{label:"File bytes",value:"42"}]}}}]},
    {id:"result-private",turnId:"turn-private",parts:[{partId:"result-part",type:"tool_result",visibility:"default",toolCallId:"call-private",isError:false}]},
    {id:"context:epoch-private",parts:[{partId:"context-part",type:"context_compaction",visibility:"default",occurredAt:1234}]},
  ]);
  expect(result[0]?.[0]).toMatchObject({type:"tool",state:"succeeded",presentation:{summary:"Read file",action:"read",targets:["README.md"],details:[{label:"File bytes",value:"42"}]}});
  expect(result[1]).toEqual([]);
  expect(result[2]?.[0]).toMatchObject({type:"context_compaction",occurredAt:1234});
  expect(JSON.stringify(result)).not.toMatch(/session-private|source-private|turn-private|call-private|epoch-private/);
});

it("preserves same-name evidence from distinct roots and prioritizes actual results within the bound",()=>{
  const project = (call: {label:string;value:string}[],result:{label:string;value:string}[]) => projectConversationTimelineParts("session",[{id:"row",turnId:"turn",parts:[{partId:"part",type:"tool_call",visibility:"default",toolName:"workspace_apply_changeset",toolCallId:"call",executionState:"succeeded",activity:{call:{summary:"Apply changes",details:call},result:{summary:"Applied changes",details:result}}}]}])[0]?.[0];
  expect(project([{label:"Outcome",value:"Pending"}],[{label:"Outcome",value:"2/2 roots applied"},{label:"note.txt",value:"update"},{label:"note.txt",value:"update"}])).toMatchObject({presentation:{details:[{label:"Outcome",value:"2/2 roots applied"},{label:"note.txt",value:"update"},{label:"note.txt",value:"update"}]}});
  const result = Array.from({length:16},(_,index)=>({label:index===0?"Outcome":"note.txt",value:String(index)}));
  expect(project(Array.from({length:16},(_,index)=>({label:`Call ${index}`,value:"Pending"})),result)).toMatchObject({presentation:{details:result}});
});

it.each([
  ["running", "approved", "approved"],
  ["running", "approval_required", "approval_required"],
  ["failed", "approved", "not_continued"],
  ["failed", "approval_required", "not_continued"],
  ["interrupted", "retry_ready", "not_continued"],
  ["cancelled", "approved", "cancelled"],
  ["failed", "succeeded", "succeeded"],
  ["failed", "recovery_required", "needs_attention"],
] as const)("projects %s turn / %s tool as %s without changing completed effects", (turnState, executionState, expected) => {
  const row = { id: "row", turnId: "turn", parts: [{ partId: "part", type: "tool_call" as const, visibility: "default" as const, toolName: "access", toolCallId: "call", executionState }] };
  const fromHistory = projectConversationTimelineParts("session", [{ ...row, process: { state: turnState } }]);
  const fromOperation = projectConversationTimelineParts("session", [row], { turnId: "turn", state: turnState });
  expect(fromHistory[0]?.[0]).toMatchObject({ state: expected });
  expect(fromOperation).toEqual(fromHistory);
  // A current operation must not change a different turn's historical status.
  expect(projectConversationTimelineParts("session", [row], { turnId: "another-turn", state: "failed" })[0]?.[0]).not.toMatchObject({ state: "not_continued" });
});

it.each([
  ["running", "waiting"],
  ["cancel_requested", "waiting"],
  ["failed", "not_continued"],
  ["interrupted", "not_continued"],
  ["succeeded", "not_continued"],
  ["cancelled", "cancelled"],
] as const)("projects a tool call without a receipt in a %s turn as %s", (state, expected) => {
  const call = (toolCallId: string) => ({
    partId: toolCallId, type: "tool_call" as const, visibility: "default" as const,
    toolName: "workspace_apply_changeset", toolCallId,
  });
  const rows = [
    { id: "old", turnId: "older-turn", parts: [call("new")] },
    { id: "current", turnId: "turn", parts: [call("completed"), call("new")] },
    { id: "receipt", turnId: "turn", parts: [
      { partId: "result", type: "tool_result" as const, visibility: "default" as const,
        toolCallId: "completed", isError: false },
    ] },
  ];
  const projected = projectConversationTimelineParts("session", rows, { turnId: "turn", state });
  expect(projected[0]).toMatchObject([{ state: "waiting" }]);
  expect(projected[1]).toMatchObject([{ state: "succeeded" }, { state: expected }]);
  expect(projected[2]).toEqual([]);
  const history = rows.map(row => row.turnId === "turn" ? { ...row, process: { state } } : row);
  expect(projectConversationTimelineParts("session", history)).toEqual(projected);
});

it.each([
  ["running", "running"],
  ["cancel_requested", "running"],
  ["failed", "needs_attention"],
  ["cancelled", "needs_attention"],
] as const)("projects a recorded running tool with a %s owner as %s", (state, expected) => {
  const rows = [{ id: "row", turnId: "turn", process: { state }, parts: [{
    partId: "call", type: "tool_call" as const, visibility: "default" as const,
    toolName: "workspace_apply_changeset", toolCallId: "call", executionState: "running" as const,
  }] }];
  expect(projectConversationTimelineParts("session", rows)[0]).toMatchObject([{ state: expected }]);
});
