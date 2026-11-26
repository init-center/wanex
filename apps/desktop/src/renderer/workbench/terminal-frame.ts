import { Terminal } from "@xterm/xterm";
import { FitAddon } from "@xterm/addon-fit";
import "@xterm/xterm/css/xterm.css";
import "./terminal-frame.css";

if (window.parent !== window) {
  let id: string | undefined;
  const terminal = new Terminal({ disableStdin: true, cursorBlink: false, fontSize: 13, lineHeight: 1.7, fontFamily: 'ui-monospace, "SF Mono", "JetBrains Mono", "Cascadia Code", Menlo, Consolas, monospace', scrollback: 5000, allowProposedApi: false,
    theme: { background: "#17181b", foreground: "#e6e2d8", cursor: "#9db1ff", selectionBackground: "#7f98ff55" } });
  const fit = new FitAddon(); terminal.loadAddon(fit); terminal.open(document.body);
  const send = (kind: string, fields: Record<string, unknown> = {}) => window.parent.postMessage({ kind, id, ...fields }, "*");
  terminal.onData(data => { if (id) send("terminal.input", { data }); });
  terminal.onResize(size => { if (id) send("terminal.resize", size); });
  terminal.onSelectionChange(() => { if (id) send("terminal.selection", { hasSelection: terminal.hasSelection() }); });
  window.addEventListener("message", event => {
    if (event.source !== window.parent || !event.data || typeof event.data !== "object") return;
    const v = event.data;
    if (v.kind === "terminal.hello") { send("terminal.ready"); return; }
    if (v.kind === "terminal.init" && !id && typeof v.id === "string") { id = v.id; fit.fit(); send("terminal.resize", { cols: terminal.cols, rows: terminal.rows }); }
    if (v.id !== id) return;
    if (v.kind === "terminal.output" && typeof v.data === "string" && v.data.length <= 65536 && Number.isSafeInteger(v.sequence)) terminal.write(v.data, () => send("terminal.ack", { sequence: v.sequence }));
    if (v.kind === "terminal.enabled" && typeof v.enabled === "boolean") terminal.options.disableStdin = !v.enabled;
    if (v.kind === "terminal.fit") { fit.fit(); send("terminal.resize", { cols: terminal.cols, rows: terminal.rows }); }
    if (v.kind === "terminal.focus") terminal.focus();
    if (v.kind === "terminal.read-selection") send("terminal.selection-text", { text: terminal.getSelection().slice(0, 24000) });
    if (v.kind === "terminal.read-tail") {
      const buffer = terminal.buffer.active;
      const lines: string[] = [];
      for (let index = 0; index < buffer.length; index += 1) {
        const line = buffer.getLine(index);
        if (line) lines.push(line.translateToString(true));
      }
      while (lines.length > 0 && lines[lines.length - 1]!.trim().length === 0) lines.pop();
      const tail = lines.slice(-80).join("\n").slice(-24000);
      send("terminal.tail-text", { text: tail });
    }
    // Queue the clear after preceding writes, preserving every output acknowledgement.
    // This changes the local viewport only; it sends no shell input or native request.
    if (v.kind === "terminal.clear") terminal.write("", () => { terminal.clear(); terminal.focus(); });
    if (v.kind === "terminal.appearance" && [v.background, v.foreground, v.cursor].every(color => typeof color === "string" && color.length <= 128 && CSS.supports("color", color)) && typeof v.fontFamily === "string" && v.fontFamily.length <= 512) {
      terminal.options.theme = { ...terminal.options.theme, background: v.background, foreground: v.foreground, cursor: v.cursor };
      terminal.options.fontFamily = v.fontFamily;
      document.body.style.backgroundColor = v.background;
      document.documentElement.style.backgroundColor = v.background;
      fit.fit();
    }
  });
  const resize = new ResizeObserver(() => fit.fit()); resize.observe(document.body);
  send("terminal.ready");
}
