import { expect, it, vi } from "vite-plus/test";
import type { CoreStore } from "@wanex/storage";
import type { ToolExecutionRecord } from "@wanex/protocol";
import { readToolExecutionCalls } from "../src/tool-execution-reads.js";

const call = (index: number) => ({ turnId: "turn", sourceMessageId: "message", toolCallId: `call-${index}` });
const execution = (index: number) => ({ ...call(index), id: `execution-${index}` }) as ToolExecutionRecord;
it("batches exact calls and performs a new storage read for every evidence pass", async () => {
  const listToolExecutions = vi.fn(async () => [execution(2), execution(0), execution(1)]);
  const getToolExecutionByCall = vi.fn();
  const storage = { listToolExecutions, getToolExecutionByCall } as unknown as CoreStore;
  const calls = [call(0), call(1), call(2)];
  expect((await readToolExecutionCalls(storage, calls)).map(item => item?.id)).toEqual(["execution-0", "execution-1", "execution-2"]);
  expect(getToolExecutionByCall).not.toHaveBeenCalled();
  listToolExecutions.mockResolvedValueOnce([execution(2)]);
  getToolExecutionByCall.mockResolvedValue(null);
  expect(await readToolExecutionCalls(storage, calls)).toEqual([null, null, execution(2)]);
  expect(listToolExecutions).toHaveBeenCalledTimes(2);
  expect(getToolExecutionByCall).toHaveBeenCalledTimes(2);
});
it("falls back for bounded-page omissions, wrong coordinates and unavailable batches", async () => {
  const listToolExecutions = vi.fn(async () => [{ ...execution(0), turnId: "other" }, { ...execution(1), sourceMessageId: "other" }]);
  const getToolExecutionByCall = vi.fn(async ({ toolCallId }: { toolCallId: string }) => execution(Number(toolCallId.slice(5))));
  const storage = { listToolExecutions, getToolExecutionByCall } as unknown as CoreStore;
  expect(await readToolExecutionCalls(storage, [call(0), call(1)])).toEqual([execution(0), execution(1)]);
  listToolExecutions.mockRejectedValueOnce(new Error("unavailable"));
  expect(await readToolExecutionCalls(storage, [call(0), call(1)])).toEqual([execution(0), execution(1)]);
  expect(getToolExecutionByCall).toHaveBeenCalledTimes(4);
});
