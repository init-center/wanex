import { expect, it } from "vite-plus/test";
import { expectOutputPhase, messagePartFromJson } from "../src/codec-message.js";
import { fromRpcSessionMessageRecord } from "../src/codec-session-message-records.js";

it("decodes durable classification independently of immutable message parts", () => {
  const content = [{type:"text",id:"answer",text:"unchanged"}];
  const wire = {id:"message",session_id:"session",sequence:1,turn_id:"turn",role:"assistant",status:"completed",
    content,execution_binding_digest:"binding",created_at:1,updated_at:2,output_phase:"final_answer"};
  const record = fromRpcSessionMessageRecord(wire);
  expect(record.outputPhase).toBe("final_answer");
  expect(record.content).toEqual(content);
  expect(fromRpcSessionMessageRecord({...wire,output_phase:null}).outputPhase).toBeUndefined();
  expect(() => fromRpcSessionMessageRecord({...wire,output_phase:"guess"})).toThrow(/output phase/);
  expect(() => fromRpcSessionMessageRecord({...wire,role:"user"})).toThrow(/assistant message/);
  expect(() => messagePartFromJson({type:"reasoning",id:"private",outputPhase:"commentary"})).toThrow();
  for (const phase of ["commentary","partial_answer","final_answer"]) expect(expectOutputPhase(phase)).toBe(phase);
  expect(messagePartFromJson({...content[0],outputPhase:"partial_answer"})).toMatchObject({outputPhase:"partial_answer"});
});
