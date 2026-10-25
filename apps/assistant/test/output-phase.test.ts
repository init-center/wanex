import {expect,it} from "vite-plus/test";
import {isSurfaceEvent} from "../src/surface/validation/events.js";

it("validates streamed output phases without coercing malformed data into a classification",()=>{
  const conversation={kind:"assistant.conversation.assistant-part-delta",sequence:1,at:1,operationId:"operation",sessionId:"session",
    attemptId:"attempt",invocationId:"invocation",partType:"text",partId:"text",text:"Output",truncated:false};
  const event={id:"event",sequence:1,type:"assistant.surface.conversation.assistant-part-delta",command:"conversation",at:1,conversation};
  expect(isSurfaceEvent(event)).toBe(true);
  for(const outputPhase of ["commentary","partial_answer","final_answer"])expect(isSurfaceEvent({...event,conversation:{...conversation,outputPhase}})).toBe(true);
  for(const outputPhase of [["commentary"],null,{},1,"guess"])expect(isSurfaceEvent({...event,conversation:{...conversation,outputPhase}})).toBe(false);
  expect(isSurfaceEvent({...event,conversation:{...conversation,partType:"reasoning",outputPhase:"commentary"}})).toBe(false);
});
