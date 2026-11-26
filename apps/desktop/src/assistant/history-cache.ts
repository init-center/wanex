import type { Snapshot } from "@wanex/assistant-ui";
import type { DesktopServerProfile } from "../server/profile.js";

type Row = Snapshot["view"]["recentSessions"][number];
export interface CachedHistory {
  readonly fingerprint: string;
  readonly recent: readonly Row[];
  readonly archived: readonly Row[];
}
export interface HistoryStorage { readonly preferredLocation?: string; rememberLocation?(key: string): void; getItem(key: string): string | null; setItem(key: string, value: string): void; }
const KEY = "wanex.conversation-index";
const LIMIT = 100;
export function profileFingerprint(profile: DesktopServerProfile): string {
  return JSON.stringify([profile.profileId, profile.serverUrl, profile.updatedAt]);
}
/** Untrusted display metadata only. No messages, credentials, capabilities or model configuration. */
export function readHistory(storage: HistoryStorage | undefined): Map<string, CachedHistory> {
  try {
    const raw = storage?.getItem(KEY);
    if (raw === undefined || raw === null || raw.length > 2_000_000) return new Map();
    const parsed: unknown = JSON.parse(raw);
    if (!Array.isArray(parsed) || parsed.length > LIMIT) return new Map();
    const result = new Map<string, CachedHistory>();
    for (const item of parsed) {
      if (!Array.isArray(item) || item.length !== 2 || typeof item[0] !== "string" || item[0].length > 256) continue;
      const value = item[1];
      if (value === null || typeof value !== "object" || typeof value.fingerprint !== "string" || value.fingerprint.length > 4096) continue;
      if (!validRows(value.recent) || !validRows(value.archived)) continue;
      result.set(item[0], { fingerprint: value.fingerprint, recent: value.recent.map(cleanRow), archived: value.archived.map(cleanRow) });
    }
    return result;
  } catch { return new Map(); }
}
export function writeHistory(storage: HistoryStorage | undefined, records: ReadonlyMap<string, CachedHistory>): void {
  try { storage?.setItem(KEY, JSON.stringify([...records].slice(-LIMIT))); } catch { /* Index caching must never block chat. */ }
}
export function cleanRows(rows: readonly Row[]): readonly Row[] { return rows.slice(0, LIMIT).map(cleanRow); }
function cleanRow(row: Row): Row {
  return { sessionId: row.sessionId, label: row.label, kind: row.kind, status: row.status, revision: row.revision,
    createdAt: row.createdAt, updatedAt: row.updatedAt, archived: row.archived, selected: false,
    ...(row.pinned === undefined ? {} : { pinned: row.pinned === true }),
    ...(typeof row.forkedFromSessionId === "string" ? { forkedFromSessionId: row.forkedFromSessionId } : {}) };
}
function validRows(value: unknown): value is Row[] {
  return Array.isArray(value) && value.length <= LIMIT && value.every(row => row !== null && typeof row === "object" &&
    ["sessionId", "label", "kind", "status"].every(key => typeof row[key] === "string" && row[key].length <= 4096) &&
    ["revision", "createdAt", "updatedAt"].every(key => Number.isSafeInteger(row[key]) && row[key] >= 0) &&
    typeof row.archived === "boolean");
}
