import type { Snapshot } from "../application/model.js";
import type { ClientEvent } from "./contracts.js";

/** Only a position in the same canonical event stream proves coverage. */
export function snapshotCoversInvalidation(
  snapshot: Snapshot | undefined,
  event: Extract<ClientEvent, { kind: "snapshot-invalidated" }> | undefined,
): boolean {
  const position = event?.position;
  return position !== undefined && snapshot?.eventStreamId === position.streamId &&
    snapshot.eventCursor >= position.sequence;
}
