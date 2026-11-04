import { useEffect, useRef, useState, type ReactNode } from "react";
import type { McpCatalog, McpContentPreview, McpServer, McpServerDetail, McpServerList, McpSettingsClient } from "../../client/contracts.js";
import { useAppTranslation } from "../../i18n/provider.js";
import { ArrowLeft, Copy, Pencil, Plus, RefreshCw, Trash2 } from "../icons/index.js";
import { Switch } from "../primitives/switch.js";
import { McpEditor } from "./mcp-editor.js";
import { freshMcpDraft, editMcpDraft, type McpDraft } from "./mcp-config.js";
import { ConfirmDialog } from "../primitives/confirm-dialog.js";
import type { SettingsNavigationGuard } from "./assistants.js";
import styles from "./capabilities.module.css";

export function McpSection({ settings, navigationGuard, openExternalUrl, onUseDraft }: { readonly settings: McpSettingsClient | undefined; readonly navigationGuard?: SettingsNavigationGuard; readonly openExternalUrl?: (url: string) => Promise<void>; readonly onUseDraft?: (text: string) => void }): ReactNode {
  const { t } = useAppTranslation("settings");
  const [servers, setServers] = useState<McpServerList>(), [selected, setSelected] = useState<McpServer>(), [detail, setDetail] = useState<McpServerDetail>(), [catalog, setCatalog] = useState<McpCatalog>();
  const [draft, setDraft] = useState<McpDraft>(), [editorDirty, setEditorDirty] = useState(false);
  const [tab, setTab] = useState<"tools" | "resources" | "prompts">("tools");
  const [busy, setBusy] = useState(false), [error, setError] = useState<"load" | "save" | "connect" | "conflict" | "catalog" | "auth">();
  const [remove, setRemove] = useState<McpServer>(), [leave, setLeave] = useState<{ next: () => void }>();
  const [preview, setPreview] = useState<(McpContentPreview & { prompt: boolean })>(), [prompt, setPrompt] = useState<McpCatalog["prompts"][number]>(), [args, setArgs] = useState<Record<string,string>>({});
  const [auth, setAuth] = useState<string>(), [authUrl, setAuthUrl] = useState<string>(), [authStatus, setAuthStatus] = useState<"complete" | "cancelled">();
  const sequence = useRef(0), live = useRef(true), current = useRef({ dirty: editorDirty, busy }); current.current = { dirty: editorDirty, busy };
  const activeAuth = useRef<string | undefined>(undefined); activeAuth.current = auth;
  const back = useRef<HTMLButtonElement>(null);
  function guard(next: () => void) { if (current.current.busy) return; if (current.current.dirty) setLeave({ next }); else next(); }
  useEffect(() => {
    live.current = true;
    if (navigationGuard) navigationGuard.current = guard;
    void load();
    return () => { live.current = false; sequence.current++; if (navigationGuard?.current === guard) navigationGuard.current = undefined; if (activeAuth.current) void settings?.cancelAuth?.({ state: activeAuth.current }); };
  }, [settings, navigationGuard]);
  useEffect(() => {
    if (!auth || !settings?.authStatus) return;
    let cancelled = false, timer: ReturnType<typeof setTimeout>;
    const poll = async () => {
      try {
        const result = await settings.authStatus!({ state: auth });
        if (cancelled) return;
        if (result.status === "pending") timer = setTimeout(() => { void poll(); }, 1000);
        else { setAuth(undefined); setAuthUrl(undefined); if (result.status === "failed") setError("auth"); else setAuthStatus(result.status); await load(); if (result.status === "complete" && selected) await show(selected); }
      } catch { if (!cancelled) { setAuth(undefined); setError("auth"); } }
    };
    void poll(); return () => { cancelled = true; clearTimeout(timer); };
  }, [auth, settings]);
  if (!settings) return null;
  const client = settings;
  async function load() { try { const result = await settings!.listServers(); if (live.current) setServers(result); } catch { if (live.current) setError("load"); } }
  function begin(value: McpDraft) { setDraft(value); setEditorDirty(false); setError(undefined); setPreview(undefined); }
  async function show(server: McpServer) {
    const version = ++sequence.current;
    setSelected(server); setDetail(undefined); setCatalog(undefined); setPreview(undefined); setPrompt(undefined); setError(undefined); setAuthStatus(undefined);
    requestAnimationFrame(() => back.current?.focus());
    try {
      if (!client.readDetail || !server.serverId) throw new Error();
      const value = await client.readDetail({ serverId: server.serverId });
      if (version !== sequence.current || !live.current) return;
      setDetail(value);
      if (server.runtimeState === "ready" && client.catalog) {
        try { const result = await client.catalog({ serverId: server.serverId }); if (version === sequence.current && live.current) { setCatalog(result); setTab(result.capabilities.tools ? "tools" : result.capabilities.resources ? "resources" : "prompts"); } }
        catch { if (version === sequence.current && live.current) setError("catalog"); }
      }
    } catch { if (version === sequence.current && live.current) setError("load"); }
  }
  async function enabled(server: McpServer, value: boolean) {
    if (!server.serverId || !server.revision) return;
    setBusy(true); setError(undefined);
    try { const result = await client.setServerEnabled({ serverId: server.serverId, expectedRevision: server.revision, enabled: value }); setServers(result.servers); if (selected) { const row = result.servers.servers.find(s => s.serverId === server.serverId); if (row) await show(row); } if (result.kind === "conflict") setError("conflict"); } catch { setError("save"); } finally { setBusy(false); }
  }
  async function reconnect() { setBusy(true); setError(undefined); try { const result = await client.reloadServers({ force: true }); setServers(result.servers); if (selected) { const row = result.servers.servers.find(s => s.serverId === selected.serverId); if (row) await show(row); } if (["failed", "rejected"].includes(result.reloadOutcome)) setError("connect"); } catch { setError("load"); } finally { setBusy(false); } }
  async function signIn() {
    if (!detail?.enabled || !client.beginAuth) return;
    let startedState: string | undefined;
    setBusy(true); setError(undefined);
    try { const result = await client.beginAuth({ serverId: detail.serverId, expectedRevision: detail.revision }); startedState = result.state; if (!live.current) { await client.cancelAuth?.({ state: result.state }); return; } setAuth(result.state); if (openExternalUrl) await openExternalUrl(result.authorizationUrl); else setAuthUrl(result.authorizationUrl); }
    catch { const state = startedState ?? activeAuth.current; if (state) await client.cancelAuth?.({ state }); setAuth(undefined); setAuthUrl(undefined); setError("auth"); } finally { setBusy(false); }
  }
  async function content(kind: "resource" | "prompt", name: string) {
    if (!detail) return; setBusy(true); setError(undefined);
    try { const value = kind === "resource" ? await client.previewResource?.({ serverId: detail.serverId, uri: name }) : await client.previewPrompt?.({ serverId: detail.serverId, name, arguments: args }); if (!value) throw new Error(); setPreview({ ...value, prompt: kind === "prompt" }); }
    catch { setError("catalog"); } finally { setBusy(false); }
  }
  const errorText = error === "load" ? "serverRequestFailed" : error === "connect" ? "serverConnectFailed" : error === "save" ? "serverSaveFailed" : error === "conflict" ? "serverConflict" : error === "auth" ? "authFailed" : "catalogFailed";
  function status(server: McpServer) { return t(server.runtimeState === "ready" ? "connected" : server.runtimeFailure === "authentication_required" ? "authRequired" : server.runtimeState === "failed" ? "connectionRejected" : "notRunning"); }
  function failureMessage(code?: string) {
    const messages = { command_not_found: "mcpFailureCommand", process_start_failed: "mcpFailureProcess", connection_timeout: "mcpFailureTimeout", authentication_required: "mcpFailureAuth", access_denied: "mcpFailureDenied", protocol_unsupported: "mcpFailureProtocol", endpoint_unavailable: "mcpFailureEndpoint", execution_unavailable: "mcpFailureExecution", credential_unavailable: "mcpFailureCredential", discovery_failed: "mcpFailureCatalog" } as const;
    return t(code && Object.hasOwn(messages, code) ? messages[code as keyof typeof messages] : "mcpFailureConnection");
  }
  return <section className={styles.page} data-ui-mcp-settings>
    <div className={styles.heading}>
      {selected || draft ? <button ref={back} type="button" className={styles.button} disabled={busy} onClick={() => guard(() => { if (draft) { setDraft(undefined); setEditorDirty(false); } else { sequence.current++; setSelected(undefined); setDetail(undefined); setCatalog(undefined); } setError(undefined); })}><ArrowLeft size={16}/>{t(draft ? "back" : "toolServers")}</button> : <h2>{t("toolServers")}</h2>}
      {!draft && !selected ? <div className={styles.actions}><button type="button" className={styles.button} aria-label={t("reconnectServers")} disabled={busy} onClick={() => void reconnect()}><RefreshCw size={15}/></button><button type="button" className={styles.button} data-ui-mcp-add disabled={busy} onClick={() => begin(freshMcpDraft())}><Plus size={16}/>{t("addServer")}</button></div> : selected && !draft && detail ? <div className={styles.actions}><button className={styles.button} disabled={busy} onClick={() => begin(editMcpDraft(detail))}><Pencil size={15}/>{t("editServer")}</button><Switch checked={selected.enabled === true} disabled={busy} aria-label={t("enabled")} onChange={e => void enabled(selected, e.currentTarget.checked)}/></div> : null}
    </div>
    {draft ? <McpEditor initial={draft} settings={client} servers={servers} onDirty={setEditorDirty} onBusy={setBusy}
      onCancel={() => guard(() => { setDraft(undefined); setEditorDirty(false); })}
      onSaved={(list, serverId) => { setServers(list); setDraft(undefined); setEditorDirty(false); const row = list.servers.find(s => s.serverId === serverId); if (row) void show(row); else { sequence.current++; setSelected(undefined); setDetail(undefined); setCatalog(undefined); } }}/>
 : selected ? <>
      <div><h2>{selected.label ?? selected.serverId}</h2><p className={styles.muted}>{status(selected)} · {t("tools", { count: selected.toolCount })}</p></div>
      {selected.runtimeFailure ? <p className={styles.error} role="status">{failureMessage(selected.runtimeFailure)}</p> : selected.configurationState === "rejected" ? <p className={styles.error} role="status">{failureMessage(selected.configurationFailure)}</p> : null}
      {selected.connection && selected.runtimeState === "ready" ? <p className={styles.muted} data-ui-mcp-connection>{selected.connection.transport === "stdio" ? "stdio" : selected.connection.transport === "sse" ? t("mcpLegacySse") : "Streamable HTTP"} · {selected.connection.protocolVersion}</p> : null}
      {detail ? <div className={styles.panel}><h3>{t("serverDetail")}</h3><code className={styles.path}>{detail.transport.kind === "streamable_http" ? detail.transport.url : [detail.transport.command, ...detail.transport.args].join(" ")}</code>
        <div className={styles.actions}>{detail.transport.kind === "streamable_http" && detail.transport.oauth && client.beginAuth ? auth ? <><span role="status">{t("signingIn")}</span>{authUrl ? <a className={styles.button} href={authUrl} target="_blank" rel="noreferrer noopener">{t("continueInBrowser")}</a> : null}<button className={styles.button} onClick={() => { const state = auth; void client.cancelAuth?.({ state }); setAuth(undefined); setAuthUrl(undefined); setAuthStatus("cancelled"); }}>{t("cancelSignIn")}</button></> : <button className={styles.button} disabled={busy || !detail.enabled} onClick={() => void signIn()}>{t("signInBrowser")}</button> : null}<button className={styles.button} disabled={busy} onClick={() => void reconnect()}><RefreshCw size={15}/>{t("retry")}</button><button className={styles.button} disabled={busy} data-danger="true" onClick={() => setRemove(selected)}><Trash2 size={15}/>{t("removeServer")}</button></div>
        {authStatus ? <p role="status">{t(authStatus === "complete" ? "signedIn" : "authCancelled")}</p> : null}
      </div> : !error ? <p role="status">{t("loadingServers")}</p> : null}
      {catalog ? <>
        <div className={styles.filters}>{(["tools", "resources", "prompts"] as const).filter(key => catalog.capabilities[key]).map(key => <button type="button" key={key} aria-pressed={tab === key} onClick={() => { setTab(key); setPrompt(undefined); setPreview(undefined); }}>{t(key === "tools" ? "tools" : key, key === "tools" ? { count: catalog.tools.length } : {})}</button>)}</div>
        {tab === "tools" ? catalog.tools.length ? <ul className={styles.list}>{catalog.tools.map(tool => <li key={tool.name} className={styles.panel}><div><h3>{tool.title ?? tool.name}</h3>{tool.description ? <p className={styles.muted}>{tool.description}</p> : null}</div><details className={styles.disclosure}><summary>{t("parameters")}</summary><pre className={styles.code}>{JSON.stringify(tool.inputSchema, null, 2)}</pre></details></li>)}</ul> : <p className={styles.muted}>{t("serverToolsEmpty")}</p> : tab === "resources" ? <ul className={styles.list}>{catalog.resources.map(resource => <li key={resource.uri} className={styles.row}><div className={styles.rowMain}><strong>{resource.name}</strong><span>{resource.description}</span></div><button className={styles.button} disabled={busy} onClick={() => void content("resource", resource.uri)}>{t("preview")}</button></li>)}</ul> : <ul className={styles.list}>{catalog.prompts.map(item => <li key={item.name} className={styles.row}><div className={styles.rowMain}><strong>{item.name}</strong><span>{item.description}</span></div><button className={styles.button} disabled={busy} onClick={() => { setPrompt(item); setArgs({}); setPreview(undefined); }}>{t("preview")}</button></li>)}</ul>}
      </> : selected.runtimeState === "ready" && !error ? <p role="status">{t("loadingServers")}</p> : null}
      {prompt ? <form className={styles.panel} onSubmit={e => { e.preventDefault(); void content("prompt", prompt.name); }}><h3>{prompt.name}</h3>{prompt.arguments.map(arg => <label key={arg.name}>{arg.name}<input className={styles.field} data-ui-field required={arg.required} value={args[arg.name] ?? ""} maxLength={16384} onChange={e => setArgs({ ...args, [arg.name]: e.currentTarget.value })}/></label>)}<div><button className={styles.button} disabled={busy} type="submit">{t("preview")}</button></div></form> : null}
      {preview ? <div className={styles.panel}><h3>{t("preview")}</h3><pre className={styles.code}>{preview.text}</pre>{preview.truncated ? <p className={styles.muted}>{t("previewTruncated")}</p> : null}<div className={styles.actions}><button className={styles.button} onClick={() => { void navigator.clipboard.writeText(preview.text).catch(() => setError("catalog")); }}><Copy size={15}/>{t("copyText")}</button>{preview.prompt && onUseDraft && !preview.truncated ? <button className={styles.button} data-primary="true" onClick={() => onUseDraft(preview.text)}>{t("useDraft")}</button> : null}</div></div> : null}
    </> : servers ? servers.servers.length ? <ul className={styles.list}>{servers.servers.map((server, index) => <li className={styles.row} data-ui-mcp-server={server.serverId ?? index} key={server.serverId ?? index}><button className={styles.rowMain} disabled={busy || !server.serverId} onClick={() => void show(server)}><strong>{server.label ?? server.serverId ?? t("invalidServer")}</strong><span>{status(server)}{server.toolCount ? ` · ${t("tools", { count: server.toolCount })}` : ""}</span></button><Switch checked={server.enabled === true} disabled={busy || !server.serverId || !server.revision} aria-label={t(server.enabled ? "disableName" : "enableName", { name: server.label ?? t("server") })} onChange={e => void enabled(server, e.currentTarget.checked)}/></li>)}</ul> : <p className={styles.empty}>{t("serversEmpty")}</p> : <p role="status">{t("loadingServers")}</p>}
    {error ? <div role="alert" data-ui-mcp-error><p className={styles.error}>{t(errorText)}</p>{error === "load" ? <button className={styles.button} onClick={() => { setError(undefined); if (selected) void show(selected); else void load(); }}>{t("retry")}</button> : null}</div> : null}
    <ConfirmDialog open={!!remove} title={t("removeNameQuestion", { name: remove?.label ?? t("thisServer") })} description={t("removeServerDescription")} confirmLabel={t("removeServer")} busy={busy} onCancel={() => setRemove(undefined)} onConfirm={() => { if (!remove?.serverId || !remove.revision) return; setBusy(true); void client.removeServer({ serverId: remove.serverId, expectedRevision: remove.revision }).then(result => { setServers(result.servers); if (result.kind === "conflict") { setError("conflict"); return; } setSelected(undefined); setDetail(undefined); setRemove(undefined); }).catch(() => setError("save")).finally(() => setBusy(false)); }}/>
    <ConfirmDialog open={!!leave} title={t("discardServerDraft")} description={t("discardServerDraftHint")} confirmLabel={t("discardChanges")} onCancel={() => setLeave(undefined)} onConfirm={() => { const next = leave?.next; setLeave(undefined); next?.(); }}/>
  </section>;
}
