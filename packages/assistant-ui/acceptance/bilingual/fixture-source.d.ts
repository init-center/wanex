import type { Snapshot } from "../../src/application/model.js";
export function baseSnapshot(): Snapshot;
export function runningSnapshot(): Snapshot;
export function reasoningSnapshot(snapshot: Snapshot): Snapshot;
export function scheduleSnapshot(): Snapshot;
export function extensionSnapshot(snapshot: Snapshot): Snapshot;
export function teamSnapshot(options?: { mode?: "discussion" | "coordinated"; coordinatorParticipantId?: string; secondAgent?: boolean }): Snapshot;
export function recoverySnapshot(snapshot: Snapshot): Snapshot;
