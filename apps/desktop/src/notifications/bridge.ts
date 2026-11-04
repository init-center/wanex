export const NOTIFICATION_IPC = { show: "wanex.desktop.notifications.show", activate: "wanex.desktop.notifications.activate" } as const;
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
}
export function isAttentionTarget(value: unknown): value is AttentionTarget {
  if (!value || typeof value !== "object" || Array.isArray(value)) return false;
  const v = value as Record<string, unknown>;
  return Object.keys(v).length === 4 && typeof v.key === "string" && /^(local|server:[a-zA-Z0-9_-]{1,128})$/u.test(v.key) && Number.isSafeInteger(v.generation) && Number(v.generation) >= 0 && (v.scope === "session" || v.scope === "group") && typeof v.id === "string" && v.id.length > 0 && v.id.length <= 256 && !/[\u0000-\u001f\u007f]/u.test(v.id);
}
export function isAttentionNotification(value: unknown): value is AttentionNotification {
  if (!value || typeof value !== "object" || Array.isArray(value)) return false;
  const v = value as Record<string, unknown>;
  return Object.keys(v).length === 3 && typeof v.id === "string" && v.id.length > 0 && v.id.length <= 256 && ["completed", "approval", "failed", "review"].includes(String(v.state)) && isAttentionTarget(v.target);
}
