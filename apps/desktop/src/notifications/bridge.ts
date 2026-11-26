export const NOTIFICATION_IPC = {
  show: "wanex.desktop.notifications.show",
  activate: "wanex.desktop.notifications.activate",
  badge: "wanex.desktop.notifications.badge",
  status: "wanex.desktop.notifications.status",
} as const;
export interface TrayActivitySummary {
  readonly running: number;
  readonly waiting: number;
  readonly unread: number;
}
export function isTrayActivitySummary(value: unknown): value is TrayActivitySummary {
  if (!value || typeof value !== "object" || Array.isArray(value)) return false;
  const v = value as Record<string, unknown>;
  const keys = Object.keys(v);
  return (
    keys.length === 3 &&
    isAttentionBadgeCount(v.running) &&
    isAttentionBadgeCount(v.waiting) &&
    isAttentionBadgeCount(v.unread)
  );
}
export interface AttentionTarget {
  readonly key: string;
  readonly generation: number;
  readonly scope: "session" | "group";
  readonly id: string;
}
export interface AttentionNotification {
  readonly id: string;
  readonly state: "completed" | "approval" | "failed" | "review";
  readonly target: AttentionTarget;
  readonly title?: string;
  readonly scheduled?: boolean;
}
export function isAttentionBadgeCount(value: unknown): value is number {
  return typeof value === "number" && Number.isSafeInteger(value) && value >= 0 && value <= 999;
}
export function isAttentionTarget(value: unknown): value is AttentionTarget {
  if (!value || typeof value !== "object" || Array.isArray(value)) return false;
  const v = value as Record<string, unknown>;
  return Object.keys(v).length === 4 && typeof v.key === "string" && /^(local|server:[a-zA-Z0-9_-]{1,128})$/u.test(v.key) && Number.isSafeInteger(v.generation) && Number(v.generation) >= 0 && (v.scope === "session" || v.scope === "group") && typeof v.id === "string" && v.id.length > 0 && v.id.length <= 256 && !/[\u0000-\u001f\u007f]/u.test(v.id);
}
export function isAttentionNotification(value: unknown): value is AttentionNotification {
  if (!value || typeof value !== "object" || Array.isArray(value)) return false;
  const v = value as Record<string, unknown>;
  const keys = Object.keys(v);
  if (keys.length < 3 || keys.length > 5) return false;
  if (!keys.every((key) => key === "id" || key === "state" || key === "target" || key === "title" || key === "scheduled")) return false;
  if (v.title !== undefined && (typeof v.title !== "string" || v.title.length === 0 || v.title.length > 120 || /[\u0000-\u001f\u007f]/u.test(v.title))) return false;
  if (v.scheduled !== undefined && typeof v.scheduled !== "boolean") return false;
  return typeof v.id === "string" && v.id.length > 0 && v.id.length <= 256 && ["completed", "approval", "failed", "review"].includes(String(v.state)) && isAttentionTarget(v.target);
}
