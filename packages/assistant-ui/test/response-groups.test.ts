import {expect,it} from "vite-plus/test";
import type {ConversationHistoryRow} from "../src/application/model.js";
import {groupResponses,isProcessPart} from "../src/ui/conversation/response-groups.js";

const row = (id:string,role:ConversationHistoryRow["role"],state="running"):ConversationHistoryRow => ({
  id,role,kind:"message",status:"completed",createdAt:1,updatedAt:2,parts:[],capabilityRequests:[],
  process:{key:"turn",state,createdAt:1,...(state==="succeeded"?{finishedAt:10}:{})},
});
it("keeps real context compaction inside its process without creating a second reply or merging guidance",()=>{
  const compact = {...row("context","system"),parts:[{key:"compact",type:"context_compaction" as const,occurredAt:5}]};
  const units = groupResponses([row("question","user"),row("progress","assistant"),compact,row("answer","assistant","succeeded"),row("guidance","user"),row("next","assistant")],new Set());
  expect(units.map(unit=>unit.kind==="row"?unit.row.id:unit.rows.map(row=>row.id))).toEqual(["question",["progress","context","answer"],"guidance",["next"]]);
  expect(isProcessPart(compact.parts[0]!)).toBe(true);
});
it("renders background compaction as a system row without another assistant reply or changing settled timing",()=>{
  const compact:ConversationHistoryRow={id:"background",role:"system",kind:"message",status:"completed",createdAt:20,updatedAt:20,parts:[{key:"compact",type:"context_compaction",occurredAt:20}],capabilityRequests:[]};
  const units=groupResponses([row("question","user"),row("answer","assistant","succeeded"),compact],new Set());
  expect(units.map(unit=>unit.kind==="row"?unit.row.id:unit.rows.map(row=>row.id))).toEqual(["question",["answer"],"background"]);
  expect(units[1]).toMatchObject({process:{finishedAt:10}});
});
it("groups canonical tool cycles but splits at accepted guidance without reordering users",()=>{
  const rows=[row("question","user"),row("progress","assistant"),row("result","tool"),row("guidance","user"),row("answer","assistant","succeeded")];
  const units=groupResponses(rows,new Set(rows.map(row=>row.id)),"operation");
  expect(units.map(unit=>unit.kind==="row"?unit.row.id:unit.rows.map(row=>row.id))).toEqual(["question",["progress","result"],"guidance",["answer"]]);
  expect(units[1]).toMatchObject({key:"response:question:0"});
  expect(units[3]).toMatchObject({key:"response:guidance:0",process:{finishedAt:10}});
});
it("retains segment identity when the tracked operation advances and avoids collisions between distinct turns",()=>{
  const rows=[row("question","user"),row("answer","assistant","succeeded")];
  const current=groupResponses(rows,new Set(["answer"]),"operation");
  const historical=groupResponses(rows,new Set(),"next-operation");
  expect(current[1]).toMatchObject({key:"response:question:0"});
  expect(historical[1]).toMatchObject({key:"response:question:0"});
  const other={...row("other","assistant"),process:{key:"other-turn",state:"running",createdAt:20}};
  const interleaved=groupResponses([...rows,other,row("later","assistant")],new Set());
  expect(new Set(interleaved.filter(unit=>unit.kind==="response").map(unit=>unit.key)).size).toBe(3);
});
it("uses terminal evidence from later canonical rows, never tool success or retry eligibility",()=>{
  const units=groupResponses([row("first","assistant"),row("last","assistant","succeeded")],new Set());
  expect(units).toHaveLength(1);
  expect(units[0]).toMatchObject({process:{state:"succeeded",finishedAt:10}});
  for(const phase of [undefined,"partial_answer","final_answer"] as const) {
    expect(isProcessPart({key:"text",type:"text",text:"answer",...(phase===undefined?{}:{outputPhase:phase})})).toBe(false);
  }
  expect(isProcessPart({key:"comment",type:"text",text:"Working",outputPhase:"commentary"})).toBe(true);
  expect(isProcessPart({key:"image",type:"resource",resourceId:"r",sha256:"hash",sizeBytes:1,kind:"image"})).toBe(false);
});
