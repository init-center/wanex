import { writeFile, mkdir } from "node:fs/promises";
import { join } from "node:path";
import type { App, BrowserWindow, OpenDialogOptions, OpenDialogReturnValue, MessageBoxOptions, MessageBoxReturnValue } from "electron";
import type { DesktopAcceptancePolicy } from "./environment.js";

export interface DesktopAcceptanceControl {
  enqueueDialog(kind: "open" | "message", result: unknown): void;
  snapshot(): ReturnType<DesktopAcceptanceRuntime["snapshot"]>;
}

/** Owns test presentation and OS effects, without changing Host/IPC authority. */
export class DesktopAcceptanceRuntime {
  private readonly dialogs: { kind: "open" | "message"; result: unknown }[] = [];
  private readonly violations: string[] = [];
  private readonly effects: { kind: string }[] = [];
  private shown = 0;
  private focused = 0;
  private windows = 0;
  private notifications = 0;

  constructor(readonly policy: DesktopAcceptancePolicy, app: App) {
    if (policy.mode === "background" && process.platform === "darwin") app.setActivationPolicy("accessory");
    // This object is only reachable from the automation driver's main-process evaluation.
    Object.defineProperty(app, "__wanexAcceptance", { value: {
      enqueueDialog: (kind: "open" | "message", result: unknown) => {
        if (!["open", "message"].includes(kind) || this.dialogs.length >= 32) throw new Error("Invalid acceptance dialog script");
        this.dialogs.push({ kind, result });
      },
      snapshot: () => this.snapshot(),
    } satisfies DesktopAcceptanceControl });
    app.on("browser-window-created", (_event, window) => this.observeWindow(window));
    if (policy.mode === "background") void app.whenReady().then(() => app.dock?.hide());
  }

  private observeWindow(window: BrowserWindow): void {
    this.windows++;
    window.on("show", () => { this.shown++; if (this.policy.mode === "background") { this.violations.push("window_shown"); window.hide(); } });
    window.on("focus", () => { this.focused++; if (this.policy.mode === "background") this.violations.push("window_focused"); });
  }

  present(window: BrowserWindow, focus = false): void {
    if (this.policy.mode === "background") return;
    if (window.isMinimized()) window.restore();
    window.show();
    if (focus) window.focus();
  }

  openDialog(options: OpenDialogOptions): OpenDialogReturnValue {
    const result = this.takeDialog("open") as Partial<OpenDialogReturnValue>;
    if (typeof result?.canceled !== "boolean" || !Array.isArray(result.filePaths) || !result.filePaths.every(path => typeof path === "string") ||
        (!result.canceled && options.properties?.includes("openDirectory") && result.filePaths.length !== 1)) {
      this.violations.push("invalid_open_dialog_result"); throw new Error("Invalid scripted directory dialog result");
    }
    return result as OpenDialogReturnValue;
  }

  messageBox(options: MessageBoxOptions): MessageBoxReturnValue {
    const result = this.takeDialog("message") as Partial<MessageBoxReturnValue>;
    if (!Number.isSafeInteger(result?.response) || result.response! < 0 || result.response! >= (options.buttons?.length ?? 1) || typeof result.checkboxChecked !== "boolean") {
      this.violations.push("invalid_message_dialog_result"); throw new Error("Invalid scripted message dialog result");
    }
    return result as MessageBoxReturnValue;
  }

  private takeDialog(kind: "open" | "message"): unknown {
    const next = this.dialogs.shift();
    if (next?.kind !== kind) { this.violations.push("unscripted_dialog"); throw new Error(`Unscripted acceptance ${kind} dialog`); }
    this.recordEffect(`dialog.${kind}`);
    return next.result;
  }

  private recordEffect(kind: string): void {
    this.effects.push({ kind });
    if (this.effects.length > 128) this.effects.shift();
  }

  recordExternal(): void { this.recordEffect("external.open"); }

  createNotification() {
    const listeners = new Map<string, () => void>();
    return {
      on: (event: string, listener: () => void) => { listeners.set(event, listener); },
      show: () => { this.notifications++; this.recordEffect("notification.show"); },
      close: () => { listeners.get("close")?.(); },
    };
  }

  snapshot() {
    return { mode: this.policy.mode, suite: this.policy.suite, systemEffects: "controlled",
      windowsCreated: this.windows, windowsShown: this.shown, windowsFocused: this.focused,
      clipboard: this.policy.suite === "native" ? "native" : "blocked", notificationsRecorded: this.notifications,
      effects: this.effects.slice(-128), pendingDialogs: this.dialogs.length, violations: [...this.violations] };
  }

  async finish(): Promise<void> {
    if (this.dialogs.length) this.violations.push("unconsumed_dialog_script");
    await mkdir(this.policy.userDataPath, { recursive: true });
    await writeFile(join(this.policy.userDataPath, `acceptance-${process.pid}.json`), JSON.stringify(this.snapshot(), null, 2));
    if (this.violations.length) throw new Error(`Desktop acceptance isolation failed: ${this.violations.join(", ")}`);
  }
}
