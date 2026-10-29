import settingsStyles from "./styles.module.css";
import sharedStyles from "../shared/styles.module.css";
import { settingsMessage, settingsError, SettingsDisplayError, renderSettingsMessage, type SettingsFeedback } from "./messages.js";
import { useAppTranslation } from "../../i18n/provider.js";
import {
  Pencil,
  PlugZap,
  Plus,
  RefreshCw,
  RotateCcw,
  Trash2,
  X,
} from "../icons/index.js";
import {
  useEffect,
  useState,
  type FormEvent,
  type ReactNode,
} from "react";
import type {
  McpSaveServerRequest,
  McpServer,
  McpServerList,
  McpServerMutationResult,
  McpSettingsClient,
  McpTransportKind,
} from "../../client/contracts.js";
import { cx } from "../cx.js";
import { Select } from "../primitives/select.js";
import { ConfirmDialog } from "../primitives/confirm-dialog.js";
import type { TFunction } from "i18next";

type FormMode =
  | { readonly kind: "create" }
  | { readonly kind: "rename"; readonly server: McpServer }
  | { readonly kind: "replace"; readonly server: McpServer };

export function McpSection({ settings }: {
  readonly settings: McpSettingsClient | undefined;
}): ReactNode {
  const { t } = useAppTranslation("settings");
  const [servers, setServers] = useState<McpServerList>();
  const [form, setForm] = useState<FormMode>();
  const [transport, setTransport] = useState<McpTransportKind>("streamable_http");
  const [busy, setBusy] = useState(false);
  const [removing, setRemoving] = useState<McpServer>();
  const [error, setError] = useState<SettingsFeedback>();
  const [status, setStatus] = useState<SettingsFeedback>();

  useEffect(() => {
    if (settings === undefined) return;
    let active = true;
    setError(undefined);
    void settings.listServers().then((value) => {
      if (active) setServers(value);
    }).catch((reason: unknown) => {
      if (active) setError(message(reason));
    });
    return () => {
      active = false;
    };
  }, [settings]);

  if (settings === undefined) return null;
  const client = settings;

  function begin(next: FormMode): void {
    setForm(next);
    setTransport(next.kind === "create"
      ? "streamable_http"
      : next.server.transport ?? "streamable_http");
    clearFeedback();
  }

  async function submit(event: FormEvent<HTMLFormElement>): Promise<void> {
    event.preventDefault();
    if (form === undefined || busy) return;
    setBusy(true);
    clearFeedback();
    try {
      const data = new FormData(event.currentTarget);
      if (form.kind === "rename") {
        const identity = actionable(form.server);
        settle(await client.updateServer({
          ...identity,
          label: requiredText(data, "label"),
        }), settingsMessage("serverRenamed"));
        return;
      }
      const request = await saveRequest(client, data, transport, form);
      settle(await client.saveServer(request),
        form.kind === "create" ? settingsMessage("serverAdded") : settingsMessage("connectionReplaced"));
    } catch (reason) {
      setError(message(reason));
    } finally {
      setBusy(false);
    }
  }

  async function setEnabled(server: McpServer, enabled: boolean): Promise<void> {
    if (busy) return;
    setBusy(true);
    clearFeedback();
    try {
      settle(await client.setServerEnabled({
        ...actionable(server),
        enabled,
      }), enabled ? settingsMessage("serverEnabled") : settingsMessage("serverDisabled"), false);
    } catch (reason) {
      setError(message(reason));
    } finally {
      setBusy(false);
    }
  }

  async function remove(server: McpServer): Promise<void> {
    const identity = actionable(server);
    if (busy) return;
    setRemoving(undefined);
    setBusy(true);
    clearFeedback();
    try {
      settle(await client.removeServer(identity), settingsMessage("serverRemoved"));
    } catch (reason) {
      setError(message(reason));
    } finally {
      setBusy(false);
    }
  }

  async function reconnect(): Promise<void> {
    if (busy) return;
    setBusy(true);
    clearFeedback();
    try {
      const result = await client.reloadServers({ force: true });
      setServers(result.servers);
      setStatus(reloadMessage(result.reloadOutcome));
    } catch (reason) {
      setError(message(reason));
    } finally {
      setBusy(false);
    }
  }

  function settle(
    result: McpServerMutationResult,
    success: SettingsFeedback,
    closeForm = true,
  ): void {
    setServers(result.servers);
    if (result.kind === "conflict") {
      setError(settingsMessage("serverConflict"));
      return;
    }
    if (closeForm) setForm(undefined);
    if (result.reloadOutcome === "rejected") {
      setError(settingsMessage("serverConnectFailed"));
      return;
    }
    setStatus(result.credentialCleanupPending
      ? settingsMessage("secureCleanup", { success })
      : success);
  }

  function clearFeedback(): void {
    setError(undefined);
    setStatus(undefined);
  }

  return (
    <section className={settingsStyles["mcp-section"]} data-ui-mcp-settings>
      <div className={settingsStyles["settings-heading"]}>
        <div><PlugZap size={15} /><strong>{t("toolServers")}</strong></div>
        <div className={settingsStyles["mcp-heading-actions"]}>
          <button
            type="button"
            className={sharedStyles["icon-button"]} data-ui-icon-button
            disabled={busy}
            onClick={() => void reconnect()}
            aria-label={t("reconnectServers")}
            title={t("reconnectServers")}
          >
            <RefreshCw size={14} />
          </button>
          <button
            type="button"
            className={settingsStyles["mcp-add"]}
            disabled={busy}
            onClick={() => begin({ kind: "create" })}
            data-ui-mcp-add
          >
            <Plus size={14} />
            {t("addServer")}
          </button>
        </div>
      </div>

      {servers === undefined && error === undefined ? (
        <p className={settingsStyles["settings-loading"]} role="status">
          {t("loadingServers")}
        </p>
      ) : servers?.servers.length === 0 ? (
        <p className={cx(sharedStyles["muted"], settingsStyles["mcp-empty"])}>
          {t("serversEmpty")}
        </p>
      ) : (
        <ul className={settingsStyles["mcp-list"]} aria-label={t("configuredServers")}>
          {servers?.servers.map((server, index) => (
            <ServerRow
              key={server.serverId ?? `invalid-${index}`}
              server={server}
              busy={busy}
              rename={() => begin({ kind: "rename", server })}
              replace={() => begin({ kind: "replace", server })}
              setEnabled={setEnabled}
              requestRemoval={() => setRemoving(server)}
            />
          ))}
        </ul>
      )}

      {form === undefined ? null : (
        <ServerForm
          mode={form}
          transport={transport}
          busy={busy}
          setTransport={setTransport}
          submit={submit}
          cancel={() => setForm(undefined)}
        />
      )}
      {error === undefined ? null : (
        <p className={settingsStyles["settings-error"]} role="alert" data-ui-mcp-error>
          {renderSettingsMessage(t, error)}
        </p>
      )}
      {status === undefined ? null : (
        <p className={settingsStyles["success"]} role="status" data-ui-mcp-status>
          {renderSettingsMessage(t, status)}
        </p>
      )}
      <ConfirmDialog
        open={removing !== undefined}
        title={t("removeNameQuestion", { name: removing?.label ?? t("thisServer") })}
        description={t("removeServerDescription")}
        confirmLabel={t("removeServer")}
        busy={busy}
        qa="mcp-remove"
        onCancel={() => setRemoving(undefined)}
        onConfirm={() => { if (removing !== undefined) void remove(removing); }}
      />
    </section>
  );
}

function ServerRow({
  server,
  busy,
  rename,
  replace,
  setEnabled,
  requestRemoval,
}: {
  readonly server: McpServer;
  readonly busy: boolean;
  readonly rename: () => void;
  readonly replace: () => void;
  readonly setEnabled: (server: McpServer, enabled: boolean) => Promise<void>;
  readonly requestRemoval: () => void;
}): ReactNode {
  const { t } = useAppTranslation("settings");
  const actionableServer = server.serverId !== undefined && server.revision !== undefined;
  return (
    <li data-ui-mcp-server={server.serverId ?? "invalid"}>
      <div className={settingsStyles["mcp-summary"]}>
        <div>
          <strong>{server.label ?? server.serverId ?? t("invalidServer")}</strong>
          <span>{transportLabel(server.transport, t)}</span>
        </div>
        <small>{server.serverId ?? t("configurationRepair")}</small>
      </div>
      <div className={settingsStyles["mcp-states"]}>
        <span data-state={server.configurationState}>
          {configurationLabel(server.configurationState, t)}
        </span>
        <span data-state={server.runtimeState}>
          {connectionLabel(server.runtimeState, t)}
        </span>
        {server.toolCount <= 0 ? null : <small>{t("tools", { count: server.toolCount })}</small>}
      </div>
      <div className={settingsStyles["mcp-controls"]}>
        <label className={settingsStyles["extension-toggle"]} title={server.enabled ? t("disableServer") : t("enableServer")}>
          <input
            type="checkbox"
            checked={server.enabled === true}
            disabled={busy || !actionableServer}
            onChange={(event) => void setEnabled(server, event.target.checked)}
            aria-label={t(server.enabled ? "disableName" : "enableName", { name: server.label ?? t("server") })}
          />
          <span />
        </label>
        <button type="button" className={sharedStyles["icon-button"]} data-ui-icon-button disabled={busy || !actionableServer} onClick={rename} aria-label={t("renameName", { name: server.label ?? t("server") })} title={t("rename")}>
          <Pencil size={13} />
        </button>
        <button type="button" className={sharedStyles["icon-button"]} data-ui-icon-button disabled={busy || !actionableServer} onClick={replace} aria-label={t("replaceNameConnection", { name: server.label ?? t("server") })} title={t("replaceConnection")}>
          <RotateCcw size={13} />
        </button>
        <button type="button" className={cx(sharedStyles["icon-button"], settingsStyles["danger-icon"])} data-ui-icon-button disabled={busy || !actionableServer} onClick={requestRemoval} aria-label={t("removeName", { name: server.label ?? t("server") })} title={t("removeServer")}>
          <Trash2 size={13} />
        </button>
      </div>
    </li>
  );
}

function ServerForm({
  mode,
  transport,
  busy,
  setTransport,
  submit,
  cancel,
}: {
  readonly mode: FormMode;
  readonly transport: McpTransportKind;
  readonly busy: boolean;
  readonly setTransport: (transport: McpTransportKind) => void;
  readonly submit: (event: FormEvent<HTMLFormElement>) => Promise<void>;
  readonly cancel: () => void;
}): ReactNode {
  const { t } = useAppTranslation("settings");
  const server = mode.kind === "create" ? undefined : mode.server;
  return (
    <form className={cx(settingsStyles["settings-form"], settingsStyles["mcp-form"])} onSubmit={(event) => void submit(event)} autoComplete="off" data-ui-mcp-form={mode.kind}>
      <div className={settingsStyles["mcp-form-heading"]}>
        <strong>{mode.kind === "create" ? t("addToolServer") : mode.kind === "rename" ? t("renameServer") : t("replaceConnection")}</strong>
        <button type="button" className={sharedStyles["icon-button"]} data-ui-icon-button onClick={cancel} aria-label={t("closeServerForm")} title={t("close")}>
          <X size={14} />
        </button>
      </div>
      <label>
        <span>{t("serverId")}</span>
        <input data-ui-field name="serverId" required maxLength={64} readOnly={mode.kind !== "create"} defaultValue={server?.serverId ?? ""} pattern="[a-z0-9][a-z0-9._-]{0,63}" />
      </label>
      <label>
        <span>{t("name")}</span>
        <input data-ui-field name="label" required maxLength={256} defaultValue={server?.label ?? ""} />
      </label>
      {mode.kind === "rename" ? null : (
        <>
          <label>
            <span>{t("connection")}</span>
            <Select name="transport" label={t("connection")} value={transport} disabled={busy}
              onValueChange={(value) => setTransport(value as McpTransportKind)}
              options={[{ value: "streamable_http", label: t("http") }, { value: "stdio", label: t("localProcess") }]} />
          </label>
          {transport === "streamable_http" ? (
            <label>
              <span>{t("url")}</span>
              <input data-ui-field name="url" type="url" required maxLength={8192} placeholder="https://example.com/mcp" />
            </label>
          ) : (
            <>
              <label>
                <span>{t("command")}</span>
                <input data-ui-field name="command" required maxLength={8192} placeholder="node" />
              </label>
              <label>
                <span>{t("workingDirectory")}</span>
                <input data-ui-field name="cwd" required maxLength={8192} placeholder="/path/to/project" />
              </label>
              <label className={settingsStyles["mcp-form-wide"]}>
                <span>{t("arguments")}</span>
                <textarea data-ui-field name="args" placeholder={t("argumentHint")} rows={3} />
              </label>
            </>
          )}
          <label>
            <span>{transport === "stdio" ? t("credentialVariable") : t("credentialHeader")}</span>
            <input data-ui-field name="credentialName" maxLength={256} defaultValue={transport === "stdio" ? "MCP_TOKEN" : "Authorization"} />
          </label>
          <label>
            <span>{t("optionalCredential")}</span>
            <input data-ui-field name="credential" type="password" maxLength={16384} autoComplete="new-password" />
          </label>
          <details className={settingsStyles["settings-advanced"]}>
            <summary>{t("connectionLimits")}</summary>
            <div className={settingsStyles["advanced-fields"]}>
              <label><span>{t("connectTimeout")}</span><input data-ui-field name="connectTimeoutMs" type="number" min={10} max={120000} defaultValue={10000} required /></label>
              <label><span>{t("requestTimeout")}</span><input data-ui-field name="requestTimeoutMs" type="number" min={10} max={120000} defaultValue={30000} required /></label>
            </div>
          </details>
          <label className={settingsStyles["checkbox"]}><input name="enabled" type="checkbox" defaultChecked={server?.enabled ?? true} /> {t("enableAfterSaving")}</label>
        </>
      )}
      <div className={sharedStyles["inline-actions"]} data-ui-inline-actions>
        <button type="submit" disabled={busy}>{busy ? t("saving") : mode.kind === "create" ? t("addServer") : t("saveChanges")}</button>
        <button type="button" disabled={busy} onClick={cancel}>{t("cancel")}</button>
      </div>
    </form>
  );
}

async function saveRequest(
  settings: McpSettingsClient,
  data: FormData,
  transport: McpTransportKind,
  mode: Exclude<FormMode, { readonly kind: "rename" }>,
): Promise<McpSaveServerRequest> {
  const serverId = requiredText(data, "serverId");
  const credential = optionalText(data, "credential");
  const credentialName = optionalText(data, "credentialName");
  if (credential !== undefined && credentialName === undefined) {
    throw new SettingsDisplayError({ key: "credentialNameRequired" });
  }
  const setup = credential === undefined ? undefined : await settings.stageCredential({
    serverId,
    transport,
    name: credentialName!,
    value: credential,
  });
  const values = setup === undefined ? [] : [{
    name: credentialName!,
    source: { kind: "credential" as const, setupId: setup.setupId },
  }];
  return {
    serverId,
    expectedRevision: mode.kind === "create"
      ? null
      : actionable(mode.server).expectedRevision,
    label: requiredText(data, "label"),
    enabled: data.get("enabled") !== null,
    connectTimeoutMs: requiredInteger(data, "connectTimeoutMs"),
    requestTimeoutMs: requiredInteger(data, "requestTimeoutMs"),
    transport: transport === "stdio"
      ? {
          kind: transport,
          command: requiredText(data, "command"),
          args: rawText(data, "args").split(/\r?\n/u).filter((value) => value.length > 0),
          cwd: requiredText(data, "cwd"),
          environment: values,
        }
      : {
          kind: transport,
          url: requiredText(data, "url"),
          headers: values,
        },
  };
}

function actionable(server: McpServer): {
  readonly serverId: string;
  readonly expectedRevision: number;
} {
  if (server.serverId === undefined || server.revision === undefined) {
    throw new SettingsDisplayError({ key: "serverRepairRequired" });
  }
  return { serverId: server.serverId, expectedRevision: server.revision };
}

function requiredInteger(data: FormData, field: string): number {
  const value = Number(requiredText(data, field));
  if (!Number.isSafeInteger(value)) throw new SettingsDisplayError({ key: "integerField", values: { field } });
  return value;
}

function requiredText(data: FormData, field: string): string {
  const value = optionalText(data, field);
  if (value === undefined) throw new SettingsDisplayError({ key: "requiredField", values: { field } });
  return value;
}

function optionalText(data: FormData, field: string): string | undefined {
  const value = rawText(data, field).trim();
  return value.length === 0 ? undefined : value;
}

function rawText(data: FormData, field: string): string {
  const value = data.get(field);
  return typeof value === "string" ? value : "";
}

function transportLabel(transport: McpTransportKind | undefined, t: TFunction<"settings">): string {
  return t(transport === "stdio" ? "localProcess" : transport === "streamable_http" ? "http" : "unknownConnection");
}

function configurationLabel(state: McpServer["configurationState"], t: TFunction<"settings">): string {
  if (state === "valid") return t("saved");
  if (state === "rejected") return t("connectionRejected");
  if (state === "invalid") return t("needsRepair");
  return t("missing");
}

function connectionLabel(state: McpServer["runtimeState"], t: TFunction<"settings">): string {
  if (state === "ready") return t("connected");
  if (state === "degraded") return t("limited");
  if (state === "failed") return t("unavailable");
  if (state === "stopped") return t("off");
  return t("notRunning");
}

function reloadMessage(outcome: "unchanged" | "published" | "rejected" | "failed"): SettingsFeedback {
  if (outcome === "published") return settingsMessage("serversReconnected");
  if (outcome === "unchanged") return settingsMessage("serversUpToDate");
  if (outcome === "rejected") return settingsMessage("someServersFailed");
  return settingsMessage("serversReconnectFailed");
}

function message(reason: unknown): SettingsFeedback {
  return settingsError(reason, "serverRequestFailed");
}
