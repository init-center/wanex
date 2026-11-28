import { useListLayoutMotion } from "../primitives/use-list-layout-motion.js";
import { Menu, MenuContent, MenuItem, MenuTrigger } from "../primitives/menu.js";
import { SettingsHeading } from "./heading.js";
import { Disclosure, DisclosureTrigger } from "../primitives/disclosure.js";
import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from "react";
import type {
  McpCatalog,
  McpContentPreview,
  McpServer,
  McpServerDetail,
  McpServerList,
  McpSettingsClient,
} from "../../client/contracts.js";
import { useAppTranslation } from "../../i18n/provider.js";
import {
  ArrowLeft,
  Copy,
  Ellipsis,
  Globe2,
  Pencil,
  Plug,
  Plus,
  RefreshCw,
  Terminal,
  Trash2,
} from "../icons/index.js";
import { Switch } from "../primitives/switch.js";
import { Segmented } from "../primitives/segmented.js";
import { McpEditor } from "./mcp-editor.js";
import { freshMcpDraft, editMcpDraft, type McpDraft } from "./mcp-config.js";
import { EditorDialog } from "../primitives/editor-dialog.js";
import { SettingsConfirmation } from "./confirmation.js";
import type { SettingsNavigationGuard } from "./assistants.js";
import styles from "./capabilities.module.css";
import actions from "../primitives/styles.module.css";
import mcpStyles from "./mcp.module.css";

interface McpSectionProps {
  readonly settings: McpSettingsClient | undefined;
  readonly navigationGuard?: SettingsNavigationGuard;
  readonly openExternalUrl?: (url: string) => Promise<void>;
  readonly onUseDraft?: (text: string) => void;
}

export function McpSection(props: McpSectionProps): ReactNode {
  const [owner, setOwner] = useState({ client: props.settings, generation: 0 });
  if (owner.client !== props.settings)
    setOwner({ client: props.settings, generation: owner.generation + 1 });
  return <McpSectionContent key={owner.generation} {...props} />;
}

function McpSectionContent({
  settings,
  navigationGuard,
  openExternalUrl,
  onUseDraft,
}: McpSectionProps): ReactNode {
  const { t } = useAppTranslation("settings");
  const listMotion = useListLayoutMotion("servers");
  const [servers, setServers] = useState<McpServerList>(),
    [selected, setSelected] = useState<McpServer>(),
    [detail, setDetail] = useState<McpServerDetail>(),
    [catalog, setCatalog] = useState<McpCatalog>();
  const [draft, setDraft] = useState<McpDraft>(),
    [editorDirty, setEditorDirty] = useState(false);
  const [tab, setTab] = useState<"tools" | "resources" | "prompts">("tools");
  const [busy, setBusy] = useState(false),
    [error, setError] = useState<
      "load" | "save" | "connect" | "conflict" | "catalog" | "preview" | "auth"
    >();
  const [remove, setRemove] = useState<McpServer>(),
    [leave, setLeave] = useState<{ next: () => void }>();
  const [preview, setPreview] = useState<McpContentPreview & { prompt: boolean }>(),
    [prompt, setPrompt] = useState<McpCatalog["prompts"][number]>(),
    [args, setArgs] = useState<Record<string, string>>({});
  const [auth, setAuth] = useState<string>(),
    [authUrl, setAuthUrl] = useState<string>(),
    [authStatus, setAuthStatus] = useState<"complete" | "cancelled">();
  const sequence = useRef(0),
    listSequence = useRef(0),
    live = useRef(true),
    current = useRef({ dirty: editorDirty, busy });
  current.current = { dirty: editorDirty, busy };
  const activeAuth = useRef<string | undefined>(undefined);
  activeAuth.current = auth;
  const selectedRef = useRef(selected);
  selectedRef.current = selected;
  const back = useRef<HTMLButtonElement>(null);
  const add = useRef<HTMLButtonElement>(null),
    editorReturn = useRef<HTMLElement | null>(null),
    confirmReturn = useRef<HTMLElement | null>(null);
  const lock = useRef(false);
  const focusAfterRemoval = useRef(false);
  useLayoutEffect(() => {
    if (!busy && !remove && !selected && focusAfterRemoval.current && add.current) {
      focusAfterRemoval.current = false;
      add.current.focus({ preventScroll: true });
    }
  }, [busy, remove, selected]);
  const lastReconnect = useRef<Parameters<McpSettingsClient["reloadServers"]>[0]>(undefined);
  const [reconnecting, setReconnecting] = useState<string>();
  const lastPreview = useRef<{ kind: "resource" | "prompt"; name: string } | undefined>(undefined);
  function guard(next: () => void) {
    if (current.current.busy) return;
    if (current.current.dirty) {
      confirmReturn.current =
        document.activeElement instanceof HTMLElement ? document.activeElement : null;
      setLeave({ next });
    } else next();
  }
  useEffect(() => {
    live.current = true;
    if (navigationGuard) navigationGuard.current = guard;
    if (settings) void load();
    return () => {
      live.current = false;
      sequence.current++;
      listSequence.current++;
      if (navigationGuard?.current === guard) navigationGuard.current = undefined;
      if (activeAuth.current)
        void settings?.cancelAuth?.({ state: activeAuth.current }).catch(() => {});
    };
  }, [settings, navigationGuard]);
  useEffect(() => {
    if (!auth || (!settings?.waitAuth && !settings?.authStatus)) return;
    let cancelled = false;
    let pollTimer: ReturnType<typeof setTimeout> | undefined;
    const controller = new AbortController();
    const awaitOutcome = async () => {
      try {
        let result = settings.waitAuth
          ? await settings.waitAuth({ state: auth }, { signal: controller.signal })
          : await settings.authStatus!({ state: auth });
        while (
          !cancelled &&
          !controller.signal.aborted &&
          result.status === "pending" &&
          !settings.waitAuth &&
          settings.authStatus
        ) {
          await new Promise<void>((resolve) => {
            pollTimer = setTimeout(resolve, 1_500);
          });
          if (cancelled || controller.signal.aborted) return;
          result = await settings.authStatus({ state: auth });
        }
        if (cancelled || controller.signal.aborted || result.status === "pending") return;
        activeAuth.current = undefined;
        setAuth(undefined);
        setAuthUrl(undefined);
        if (result.status === "failed") setError("auth");
        else setAuthStatus(result.status);
        const latest = await load();
        const currentSelected = selectedRef.current;
        if (live.current && result.status === "complete" && currentSelected) {
          const row = latest?.servers.find(
            (server) => server.serverId === currentSelected.serverId,
          );
          if (row) await show(row);
          setAuthStatus("complete");
        }
      } catch {
        if (!cancelled && !controller.signal.aborted) {
          stopAuth();
          setError("auth");
        }
      }
    };
    void awaitOutcome();
    return () => {
      cancelled = true;
      if (pollTimer !== undefined) clearTimeout(pollTimer);
      controller.abort();
    };
  }, [auth, settings]);
  if (!settings) return null;
  const client = settings;
  async function load() {
    const version = ++listSequence.current;
    try {
      const result = await settings!.listServers();
      if (live.current && version === listSequence.current) {
        setServers(result);
        return result;
      }
    } catch {
      if (live.current && version === listSequence.current) setError("load");
    }
    return undefined;
  }
  function begin(value: McpDraft) {
    editorReturn.current =
      document.activeElement instanceof HTMLElement ? document.activeElement : null;
    setDraft(value);
    setEditorDirty(false);
    setError(undefined);
    setPreview(undefined);
  }
  async function show(server: McpServer, refresh = false) {
    const version = ++sequence.current;
    if (activeAuth.current && selected?.serverId !== server.serverId) stopAuth();
    setSelected(server);
    if (!refresh || detail?.revision !== server.revision) {
      setDetail(undefined);
      setCatalog(undefined);
    }
    if (!refresh) {
      setPreview(undefined);
      setPrompt(undefined);
      setAuthStatus(undefined);
      requestAnimationFrame(() => back.current?.focus());
    }
    setError(undefined);
    try {
      if (!client.readDetail || !server.serverId) throw new Error();
      const value = await client.readDetail({ serverId: server.serverId });
      if (version !== sequence.current || !live.current) return;
      if (value.serverId !== server.serverId) throw new Error();
      setDetail(value);
      if (server.runtimeState === "ready" && client.catalog) {
        try {
          const result = await client.catalog({ serverId: server.serverId });
          if (version === sequence.current && live.current) {
            setCatalog(result);
            setTab(
              result.capabilities.tools
                ? "tools"
                : result.capabilities.resources
                  ? "resources"
                  : "prompts",
            );
          }
        } catch {
          if (version === sequence.current && live.current) setError("catalog");
        }
      }
    } catch {
      if (version === sequence.current && live.current) setError("load");
    }
  }
  async function enabled(server: McpServer, value: boolean) {
    if (!server.serverId || !server.revision || lock.current) return;
    lock.current = true;
    listSequence.current++;
    setBusy(true);
    setError(undefined);
    try {
      const result = await client.setServerEnabled({
        serverId: server.serverId,
        expectedRevision: server.revision,
        enabled: value,
      });
      if (!live.current) return;
      setServers(result.servers);
      if (selected) {
        const row = result.servers.servers.find((s) => s.serverId === server.serverId);
        if (row) await show(row);
      }
      if (result.kind === "conflict") setError("conflict");
    } catch {
      if (live.current) setError("save");
    } finally {
      lock.current = false;
      if (live.current) setBusy(false);
    }
  }
  async function reconnect(
    request: Parameters<McpSettingsClient["reloadServers"]>[0] = { force: true },
  ) {
    if (lock.current) return;
    lock.current = true;
    lastReconnect.current = request;
    listSequence.current++;
    setBusy(true);
    setReconnecting(request?.serverId);
    setError(undefined);
    try {
      const result = await client.reloadServers(request);
      if (!live.current) return;
      setServers(result.servers);
      if (selected) {
        const row = result.servers.servers.find((s) => s.serverId === selected.serverId);
        if (row) await show(row, true);
      }
      if (["failed", "rejected"].includes(result.reloadOutcome)) setError("connect");
    } catch {
      if (live.current) setError("connect");
    } finally {
      lock.current = false;
      if (live.current) {
        setBusy(false);
        setReconnecting(undefined);
      }
    }
  }
  function reconnectServer(server: McpServer) {
    if (server.serverId && server.revision && server.enabled)
      void reconnect({ serverId: server.serverId, expectedRevision: server.revision });
  }

  function stopAuth() {
    const state = activeAuth.current;
    activeAuth.current = undefined;
    setAuth(undefined);
    setAuthUrl(undefined);
    if (state)
      void client.cancelAuth?.({ state }).catch(() => {
        if (live.current) setError("auth");
      });
  }
  async function signIn() {
    if (!detail?.enabled || !client.beginAuth || lock.current) return;
    let startedState: string | undefined;
    lock.current = true;
    setBusy(true);
    setError(undefined);
    setAuthStatus(undefined);
    try {
      const result = await client.beginAuth({
        serverId: detail.serverId,
        expectedRevision: detail.revision,
      });
      startedState = result.state;
      if (!live.current) {
        await client.cancelAuth?.({ state: result.state });
        return;
      }
      activeAuth.current = result.state;
      setAuth(result.state);
      if (openExternalUrl) await openExternalUrl(result.authorizationUrl);
      else setAuthUrl(result.authorizationUrl);
    } catch {
      const state = startedState ?? activeAuth.current;
      if (state) await client.cancelAuth?.({ state }).catch(() => {});
      if (live.current) {
        activeAuth.current = undefined;
        setAuth(undefined);
        setAuthUrl(undefined);
        setError("auth");
      }
    } finally {
      lock.current = false;
      if (live.current) setBusy(false);
    }
  }
  async function content(kind: "resource" | "prompt", name: string) {
    if (!detail || lock.current) return;
    const version = sequence.current;
    lastPreview.current = { kind, name };
    lock.current = true;
    setBusy(true);
    setError(undefined);
    try {
      const value =
        kind === "resource"
          ? await client.previewResource?.({ serverId: detail.serverId, uri: name })
          : await client.previewPrompt?.({ serverId: detail.serverId, name, arguments: args });
      if (!value) throw new Error();
      if (live.current && version === sequence.current)
        setPreview({ ...value, prompt: kind === "prompt" });
    } catch {
      if (live.current && version === sequence.current) setError("preview");
    } finally {
      lock.current = false;
      if (live.current) setBusy(false);
    }
  }
  const errorText =
    error === "load"
      ? "serverRequestFailed"
      : error === "connect"
        ? "serverConnectFailed"
        : error === "save"
          ? "serverSaveFailed"
          : error === "conflict"
            ? "serverConflict"
            : error === "auth"
              ? "authFailed"
              : error === "preview"
                ? "mcpPreviewFailed"
                : "catalogFailed";
  function status(server: McpServer) {
    return t(
      server.runtimeState === "ready"
        ? "connected"
        : server.runtimeFailure === "authentication_required"
          ? "authRequired"
          : server.runtimeState === "failed"
            ? "mcpConnectionFailed"
            : "notRunning",
    );
  }
  function failureMessage(code?: string) {
    const messages = {
      command_not_found: "mcpFailureCommand",
      process_start_failed: "mcpFailureProcess",
      connection_timeout: "mcpFailureTimeout",
      authentication_required: "mcpFailureAuth",
      access_denied: "mcpFailureDenied",
      protocol_unsupported: "mcpFailureProtocol",
      endpoint_unavailable: "mcpFailureEndpoint",
      execution_unavailable: "mcpFailureExecution",
      credential_unavailable: "mcpFailureCredential",
      discovery_failed: "mcpFailureCatalog",
    } as const;
    return t(
      code && Object.hasOwn(messages, code)
        ? messages[code as keyof typeof messages]
        : "mcpFailureConnection",
    );
  }
  function requestRemove(server: McpServer) {
    confirmReturn.current =
      document.activeElement instanceof HTMLElement ? document.activeElement : null;
    setError(undefined);
    setRemove(server);
  }
  async function removeServer() {
    if (!remove?.serverId || !remove.revision || lock.current) return;
    lock.current = true;
    listSequence.current++;
    setBusy(true);
    setError(undefined);
    try {
      const result = await client.removeServer({
        serverId: remove.serverId,
        expectedRevision: remove.revision,
      });
      if (!live.current) return;
      setServers(result.servers);
      if (result.kind === "conflict") {
        setError("conflict");
        return;
      }
      sequence.current++;
      stopAuth();
      focusAfterRemoval.current = true;
      setSelected(undefined);
      setDetail(undefined);
      setCatalog(undefined);
      setRemove(undefined);
    } catch {
      if (live.current) setError("save");
    } finally {
      lock.current = false;
      if (live.current) setBusy(false);
    }
  }
  const listBusy = busy && !draft;
  return (
    <section className={styles.page} data-ui-mcp-settings>
      <SettingsHeading
        title={selected ? "" : t("toolServers")}
        description={selected ? undefined : t("toolServersHint")}
        className={styles.heading}
      >
        {selected ? (
          <button
            ref={back}
            type="button"
            className={actions.button}
            data-variant="quiet"
            disabled={listBusy}
            onClick={() =>
              guard(() => {
                sequence.current++;
                stopAuth();
                setSelected(undefined);
                setDetail(undefined);
                setCatalog(undefined);
                setPreview(undefined);
                setPrompt(undefined);
                setError(undefined);
                requestAnimationFrame(() => add.current?.focus({ preventScroll: true }));
              })
            }
          >
            <ArrowLeft size={16} />
            {t("toolServers")}
          </button>
        ) : null}
        {!selected ? (
          <div className={styles.actions}>
            <button
              type="button"
              className={mcpStyles.icon}
              aria-label={t("reconnectServers")}
              disabled={listBusy}
              onClick={() => void reconnect()}
            >
              <RefreshCw size={16} />
            </button>
            <button
              ref={add}
              type="button"
              className={actions.button}
              data-ui-mcp-add
              data-primary="true"
              disabled={listBusy}
              onClick={() => begin(freshMcpDraft())}
            >
              <Plus size={16} />
              {t("addServer")}
            </button>
          </div>
        ) : detail ? (
          <div className={styles.actions}>
            <button
              className={actions.button}
              disabled={listBusy}
              onClick={() => begin(editMcpDraft(detail))}
            >
              <Pencil size={15} />
              {t("editServer")}
            </button>
            <Switch
              checked={selected.enabled === true}
              disabled={listBusy}
              aria-label={t("enabled")}
              onChange={(e) => void enabled(selected, e.currentTarget.checked)}
            />
          </div>
        ) : null}
      </SettingsHeading>
      {selected ? (
        <>
          <div>
            <h2>{selected.label ?? selected.serverId}</h2>
            <p className={styles.muted}>
              {status(selected)} · {t("tools", { count: selected.toolCount })}
            </p>
          </div>
          {selected.runtimeFailure ? (
            <p className={styles.error} role="status">
              {failureMessage(selected.runtimeFailure)}
            </p>
          ) : selected.configurationState === "rejected" ? (
            <p className={styles.error} role="status">
              {failureMessage(selected.configurationFailure)}
            </p>
          ) : null}
          {selected.connection && selected.runtimeState === "ready" ? (
            <p className={styles.muted} data-ui-mcp-connection>
              {selected.connection.transport === "stdio"
                ? "stdio"
                : selected.connection.transport === "sse"
                  ? t("mcpLegacySse")
                  : "Streamable HTTP"}{" "}
              · {selected.connection.protocolVersion}
            </p>
          ) : null}
          {detail ? (
            <div className={styles.panel}>
              <h3>{t("serverDetail")}</h3>
              <code className={styles.path}>
                {detail.transport.kind === "streamable_http"
                  ? detail.transport.url
                  : [detail.transport.command, ...detail.transport.args].join(" ")}
              </code>
              <div className={styles.actions}>
                {detail.transport.kind === "streamable_http" &&
                detail.transport.oauth &&
                client.beginAuth ? (
                  auth ? (
                    <>
                      <span role="status">{t("signingIn")}</span>
                      {authUrl ? (
                        <a
                          className={actions.button}
                          href={authUrl}
                          target="_blank"
                          rel="noreferrer noopener"
                        >
                          {t("continueInBrowser")}
                        </a>
                      ) : null}
                      <button
                        className={actions.button}
                        onClick={() => {
                          stopAuth();
                          setAuthStatus("cancelled");
                        }}
                      >
                        {t("cancelSignIn")}
                      </button>
                    </>
                  ) : (
                    <button
                      className={actions.button}
                      disabled={busy || !detail.enabled}
                      onClick={() => void signIn()}
                    >
                      {t("signInBrowser")}
                    </button>
                  )
                ) : null}
                <button
                  className={actions.button}
                  disabled={busy || !selected.enabled || !selected.revision}
                  onClick={() => reconnectServer(selected)}
                >
                  <RefreshCw size={15} />
                  {t(reconnecting === selected.serverId ? "reconnectingServer" : "reconnectServer")}
                </button>
                <button
                  className={actions.button}
                  disabled={busy}
                  data-danger="true"
                  onClick={() => requestRemove(selected)}
                >
                  <Trash2 size={15} />
                  {t("removeServer")}
                </button>
              </div>
              {authStatus ? (
                <p role="status">{t(authStatus === "complete" ? "signedIn" : "authCancelled")}</p>
              ) : null}
            </div>
          ) : !error ? (
            <p role="status">{t("loadingServers")}</p>
          ) : null}
          {catalog ? (
            <>
              <Segmented
                label={t("serverDetail")}
                value={tab}
                disabled={busy}
                onChange={(value) => {
                  setTab(value);
                  setPrompt(undefined);
                  setPreview(undefined);
                }}
                options={(["tools", "resources", "prompts"] as const)
                  .filter((key) => catalog.capabilities[key])
                  .map((key) => ({
                    value: key,
                    label: t(
                      key === "tools" ? "tools" : key,
                      key === "tools" ? { count: catalog.tools.length } : {},
                    ),
                  }))}
              />
              {tab === "tools" ? (
                catalog.tools.length ? (
                  <ul className={styles.list}>
                    {catalog.tools.map((tool) => (
                      <li key={tool.name} className={styles.panel}>
                        <div>
                          <h3>{tool.title ?? tool.name}</h3>
                          {tool.description ? (
                            <p className={styles.muted}>{tool.description}</p>
                          ) : null}
                        </div>
                        <Disclosure className={styles.disclosure}>
                          <DisclosureTrigger>{t("parameters")}</DisclosureTrigger>
                          <pre className={styles.code}>
                            {JSON.stringify(tool.inputSchema, null, 2)}
                          </pre>
                        </Disclosure>
                      </li>
                    ))}
                  </ul>
                ) : (
                  <p className={styles.muted}>{t("serverToolsEmpty")}</p>
                )
              ) : tab === "resources" ? (
                <ul className={styles.list}>
                  {catalog.resources.map((resource) => (
                    <li key={resource.uri} className={styles.row}>
                      <div className={styles.rowMain}>
                        <strong>{resource.name}</strong>
                        <span>{resource.description}</span>
                      </div>
                      <button
                        className={actions.button}
                        disabled={busy}
                        onClick={() => void content("resource", resource.uri)}
                      >
                        {t("preview")}
                      </button>
                    </li>
                  ))}
                </ul>
              ) : (
                <ul className={styles.list}>
                  {catalog.prompts.map((item) => (
                    <li key={item.name} className={styles.row}>
                      <div className={styles.rowMain}>
                        <strong>{item.name}</strong>
                        <span>{item.description}</span>
                      </div>
                      <button
                        className={actions.button}
                        disabled={busy}
                        onClick={() => {
                          setPrompt(item);
                          setArgs({});
                          setPreview(undefined);
                        }}
                      >
                        {t("preview")}
                      </button>
                    </li>
                  ))}
                </ul>
              )}
            </>
          ) : selected.runtimeState === "ready" && !error ? (
            <p role="status">{t("loadingServers")}</p>
          ) : null}
          {prompt ? (
            <form
              className={styles.panel}
              onSubmit={(e) => {
                e.preventDefault();
                void content("prompt", prompt.name);
              }}
            >
              <h3>{prompt.name}</h3>
              {prompt.arguments.map((arg) => (
                <label key={arg.name}>
                  {arg.name}
                  <input
                    className={styles.field}
                    data-ui-field
                    disabled={busy}
                    required={arg.required}
                    value={args[arg.name] ?? ""}
                    maxLength={16384}
                    onChange={(e) => setArgs({ ...args, [arg.name]: e.currentTarget.value })}
                  />
                </label>
              ))}
              <div>
                <button className={actions.button} disabled={busy} type="submit">
                  {t("preview")}
                </button>
              </div>
            </form>
          ) : null}
          {preview ? (
            <div className={styles.panel}>
              <h3>{t("preview")}</h3>
              <pre className={styles.code}>{preview.text}</pre>
              {preview.truncated ? <p className={styles.muted}>{t("previewTruncated")}</p> : null}
              <div className={styles.actions}>
                <button
                  className={actions.button}
                  onClick={() => {
                    void navigator.clipboard
                      .writeText(preview.text)
                      .catch(() => setError("catalog"));
                  }}
                >
                  <Copy size={15} />
                  {t("copyText")}
                </button>
                {preview.prompt && onUseDraft && !preview.truncated ? (
                  <button
                    className={actions.button}
                    data-primary="true"
                    onClick={() => onUseDraft(preview.text)}
                  >
                    {t("useDraft")}
                  </button>
                ) : null}
              </div>
            </div>
          ) : null}
        </>
      ) : servers ? (
        servers.servers.length ? (
          <ul ref={listMotion} className={mcpStyles.list} data-ui-mcp-servers>
            {servers.servers.map((server, index) => (
              <li
                className={mcpStyles.row}
                data-ui-list-item={server.serverId ?? index}
                data-ui-mcp-server={server.serverId ?? index}
                key={server.serverId ?? index}
              >
                <span className={mcpStyles.mark}>
                  {server.transport === "stdio" ? (
                    <Terminal size={18} />
                  ) : server.transport === "streamable_http" ? (
                    <Globe2 size={18} />
                  ) : (
                    <Plug size={18} />
                  )}
                </span>
                <button
                  className={mcpStyles.name}
                  disabled={listBusy || !server.serverId}
                  onClick={() => void show(server)}
                >
                  <strong>{server.label ?? server.serverId ?? t("invalidServer")}</strong>
                  <small>
                    {!server.enabled
                      ? t("mcpDisabled")
                      : server.runtimeFailure === "connection_timeout"
                        ? t("mcpConnectionTimeout")
                        : server.runtimeFailure
                          ? status(server)
                          : t("tools", { count: server.toolCount })}
                  </small>
                </button>
                {server.enabled ? (
                  <div className={mcpStyles.recovery}>
                    <span
                      className={mcpStyles.status}
                      data-state={
                        reconnecting === server.serverId ? "connecting" : server.runtimeState
                      }
                      role={reconnecting === server.serverId ? "status" : undefined}
                    >
                      {reconnecting === server.serverId ? t("reconnectingServer") : status(server)}
                    </span>
                    {server.revision &&
                    (server.runtimeState === "failed" ||
                      server.configurationState === "rejected") ? (
                      <button
                        className={actions.button}
                        data-ui-mcp-reconnect={server.serverId}
                        disabled={listBusy}
                        onClick={() => reconnectServer(server)}
                      >
                        {t("retry")}
                      </button>
                    ) : null}
                  </div>
                ) : null}
                <Switch
                  checked={server.enabled === true}
                  disabled={listBusy || !server.serverId || !server.revision}
                  aria-label={t(server.enabled ? "disableName" : "enableName", {
                    name: server.label ?? t("server"),
                  })}
                  onChange={(e) => void enabled(server, e.currentTarget.checked)}
                />
                <Menu>
                  <MenuTrigger>
                    <button
                      type="button"
                      className={mcpStyles.icon}
                      data-ui-mcp-more={server.serverId}
                      aria-label={t("serverDetail")}
                      disabled={listBusy || !server.serverId}
                    >
                      <Ellipsis size={16} />
                    </button>
                  </MenuTrigger>
                  <MenuContent label={server.label ?? t("server")} align="end">
                    <MenuItem title={t("serverDetail")} onSelect={() => void show(server)} />
                    <MenuItem
                      title={t("reconnectServer")}
                      icon={<RefreshCw size={14} />}
                      disabled={!server.enabled || !server.revision}
                      onSelect={() => reconnectServer(server)}
                    />
                    <MenuItem
                      title={t("removeServer")}
                      icon={<Trash2 size={14} />}
                      disabled={!server.revision}
                      onSelect={() => requestRemove(server)}
                    />
                  </MenuContent>
                </Menu>
              </li>
            ))}
          </ul>
        ) : (
          <p className={styles.empty}>{t("serversEmpty")}</p>
        )
      ) : !error ? (
        <p role="status">{t("loadingServers")}</p>
      ) : null}
      {error && !remove && !draft ? (
        <div role="alert" data-ui-mcp-error>
          <p className={styles.error}>{t(errorText)}</p>
          {error === "load" || error === "catalog" || error === "connect" || error === "preview" ? (
            <button
              className={actions.button}
              onClick={() => {
                setError(undefined);
                if (error === "preview" && lastPreview.current)
                  void content(lastPreview.current.kind, lastPreview.current.name);
                else if (error === "connect") void reconnect(lastReconnect.current);
                else if (selected) void show(selected);
                else void load();
              }}
            >
              {t("retry")}
            </button>
          ) : null}
        </div>
      ) : null}
      {draft ? (
        <EditorDialog
          title={t(draft.revision === null ? "addToolServer" : "editServer")}
          closeLabel={t("closeServerForm")}
          busy={busy}
          returnFocus={editorReturn}
          onClose={() =>
            guard(() => {
              setDraft(undefined);
              setEditorDirty(false);
            })
          }
        >
          <McpEditor
            initial={draft}
            settings={client}
            servers={servers}
            onDirty={setEditorDirty}
            onBusy={setBusy}
            onCancel={() =>
              guard(() => {
                setDraft(undefined);
                setEditorDirty(false);
              })
            }
            onSaved={(list, serverId) => {
              listSequence.current++;
              setServers(list);
              setDraft(undefined);
              setEditorDirty(false);
              const row = list.servers.find((s) => s.serverId === serverId);
              if (row) void show(row);
              else {
                sequence.current++;
                setSelected(undefined);
                setDetail(undefined);
                setCatalog(undefined);
              }
            }}
          />
          {leave ? (
            <SettingsConfirmation
              title={t("discardServerDraft")}
              description={t("discardServerDraftHint")}
              confirmLabel={t("discardChanges")}
              cancelLabel={t("cancel")}
              busy={false}
              isBusy={() => lock.current}
              returnFocus={confirmReturn}
              fallbackFocus={editorReturn}
              qa="mcp-discard"
              onCancel={() => setLeave(undefined)}
              onConfirm={() => {
                const next = leave.next;
                setLeave(undefined);
                next();
              }}
            />
          ) : null}
        </EditorDialog>
      ) : null}
      {remove ? (
        <SettingsConfirmation
          title={t("removeNameQuestion", { name: remove.label ?? t("thisServer") })}
          description={t("removeServerDescription")}
          confirmLabel={t("removeServer")}
          cancelLabel={t("cancel")}
          busy={busy}
          isBusy={() => lock.current}
          returnFocus={confirmReturn}
          fallbackFocus={add}
          error={error ? t(errorText) : undefined}
          qa="mcp-remove"
          onCancel={() => {
            setRemove(undefined);
            setError(undefined);
          }}
          onConfirm={() => void removeServer()}
        />
      ) : null}
    </section>
  );
}
