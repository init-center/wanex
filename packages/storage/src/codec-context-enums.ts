import type { ContextEpochState } from "@wanex/protocol";
import { expectOneOf } from "./codec-common.js";

export const expectContextEpochState = (value: unknown): ContextEpochState =>
  expectOneOf(value, "context_epoch.state", "context epoch state", [
    "building", "active", "superseded", "failed",
  ]);
