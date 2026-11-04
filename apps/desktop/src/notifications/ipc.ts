import { NOTIFICATION_IPC, isAttentionNotification, type AttentionTarget } from "./bridge.js";
interface NativeNotification {
  on(event: "click" | "close", listener: () => void): unknown;
  show(): void;
  close(): void;
}
interface WindowOwner {
  readonly webContents: { readonly mainFrame: unknown; send(channel: string, target: AttentionTarget): void };
  isDestroyed(): boolean;
  isFocused(): boolean;
  show(): void;
  focus(): void;
  restore(): void;
  isMinimized(): boolean;
}
/** Injected Electron factories are borrowed; issued notifications belong to this lifecycle. */
export function installAttentionNotifications(options: {
  readonly ipcMain: { handle(channel: string, listener: (event: { sender: unknown; senderFrame?: unknown }, value?: unknown) => Promise<unknown>): void; removeHandler(channel: string): void };
  readonly getWindow: () => WindowOwner | undefined;
  readonly locale: () => "en" | "zh-CN";
  readonly supported: () => boolean;
  readonly create: (options: { title: string; body: string; silent: boolean }) => NativeNotification;
}): () => void {
  const active = new Set<NativeNotification>();
  const byTarget = new Map<string, NativeNotification>();
  const seen = new Set<string>();
  let disposed = false;
  options.ipcMain.handle(NOTIFICATION_IPC.show, async (event, value) => {
    const window = options.getWindow();
    if (!window || window.isDestroyed() || event.sender !== window.webContents || event.senderFrame !== window.webContents.mainFrame) throw new Error("Notification requires the owned main frame");
    if (!isAttentionNotification(value)) throw new Error("Invalid notification");
    const key = JSON.stringify([value.target.key, value.target.generation, value.target.scope, value.target.id, value.id]);
    if (seen.has(key)) return false;
    seen.add(key); if (seen.size > 1024) seen.delete(seen.values().next().value!);
    const targetKey = JSON.stringify([value.target.key, value.target.generation, value.target.scope, value.target.id]);
    if (disposed || window.isFocused() || !options.supported() || (!byTarget.has(targetKey) && active.size >= 16)) return false;
    const previous = byTarget.get(targetKey);
    if (previous) { active.delete(previous); byTarget.delete(targetKey); previous.close(); }
    const copy = options.locale() === "zh-CN" ? { completed: "回复已完成", approval: "有一项操作需要你批准", failed: "回复失败，请查看详情", review: "对话需要你处理" } : { completed: "Response completed", approval: "An operation needs your approval", failed: "Response failed. Open the chat for details.", review: "A chat needs your attention" };
    const notification = options.create({ title: "Wanex", body: copy[value.state], silent: true });
    active.add(notification);
    byTarget.set(targetKey, notification);
    notification.on("close", () => { active.delete(notification); if (byTarget.get(targetKey) === notification) byTarget.delete(targetKey); });
    notification.on("click", () => {
      if (disposed || byTarget.get(targetKey) !== notification) return;
      byTarget.delete(targetKey);
      active.delete(notification);
      const current = options.getWindow();
      if (current !== window || window.isDestroyed()) return;
      if (window.isMinimized()) window.restore();
      window.show(); window.focus(); window.webContents.send(NOTIFICATION_IPC.activate, value.target);
    });
    notification.show();
    return true;
  });
  return () => { disposed = true; options.ipcMain.removeHandler(NOTIFICATION_IPC.show); for (const item of active) item.close(); active.clear(); byTarget.clear(); seen.clear(); };
}
