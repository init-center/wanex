import { Disclosure, DisclosureTrigger } from "../primitives/disclosure.js";
import { useEffect, useId, useLayoutEffect, useMemo, useRef, useState } from "react";
import type { McpServerDetail, McpServerList, McpSettingsClient } from "../../client/contracts.js";
import { useAppTranslation } from "../../i18n/provider.js";
import { Plus, X } from "../icons/index.js";
import { Select } from "../primitives/select.js";
import { Switch } from "../primitives/switch.js";
import { Segmented } from "../primitives/segmented.js";
import {
  McpConfigError,
  editMcpDraft,
  parseMcpJson,
  serializeMcpJson,
  type McpDraft,
  type McpDraftValue,
  type McpJsonEntry,
} from "./mcp-config.js";
import styles from "./capabilities.module.css";
import actions from "../primitives/styles.module.css";
import mcpStyles from "./mcp.module.css";

export function McpEditor({
  initial,
  settings,
  servers,
  onDirty,
  onBusy,
  onCancel,
  onSaved,
}: {
  initial: McpDraft;
  settings: McpSettingsClient;
  servers: McpServerList | undefined;
  onDirty(value: boolean): void;
  onBusy(value: boolean): void;
  onCancel(): void;
  onSaved(servers: McpServerList, serverId?: string): void;
}) {
  const { t } = useAppTranslation("settings");
  const [draft, setDraft] = useState(initial),
    [mode, setMode] = useState<"form" | "json">("form");
  const [json, setJson] = useState(() => serializeMcpJson([initial]));
  const [busy, setBusy] = useState(false),
    [issue, setIssue] = useState<McpConfigError>();
  const [error, setError] = useState<"save" | "conflict">();
  const [currentDetail, setCurrentDetail] = useState<McpServerDetail>(),
    [reviewError, setReviewError] = useState(false);
  const [admittedBaseline, setAdmittedBaseline] = useState(initial);
  const [skipped, setSkipped] = useState<string[]>([]),
    [saved, setSaved] = useState<string[]>([]);
  const [resultServers, setResultServers] = useState(servers);
  const lock = useRef(false),
    live = useRef(true);
  const jsonHint = useId();
  const review = useRef<HTMLElement>(null);
  useLayoutEffect(() => {
    if (currentDetail) review.current?.focus();
  }, [currentDetail]);
  const headerCache = useRef(initial.httpValues);
  const baseline = useRef(JSON.stringify(initial)),
    jsonBaseline = useRef(serializeMcpJson([initial]));
  useEffect(() => {
    live.current = true;
    return () => {
      live.current = false;
    };
  }, []);
  const dirty =
    mode === "json"
      ? json !== jsonBaseline.current || draft.label !== initial.label
      : JSON.stringify(draft) !== baseline.current;
  useEffect(() => {
    onDirty(dirty);
  }, [dirty, onDirty]);
  const parsed = useMemo((): { entries: McpJsonEntry[]; error?: McpConfigError } => {
    if (mode !== "json") return { entries: [] };
    try {
      return { entries: parseMcpJson(json, { ...admittedBaseline, label: draft.label }) };
    } catch (error) {
      return {
        entries: [],
        error: error instanceof McpConfigError ? error : new McpConfigError("syntax"),
      };
    }
  }, [json, mode, admittedBaseline, draft.label]);
  const singleJson = useMemo(() => {
    try {
      const value: unknown = JSON.parse(json);
      return (
        value !== null &&
        typeof value === "object" &&
        !Array.isArray(value) &&
        !("mcpServers" in value) &&
        !("mcp" in value) &&
        ("command" in value || "url" in value || "type" in value)
      );
    } catch {
      return false;
    }
  }, [json]);
  const collision = (name: string) =>
    (resultServers ?? servers)?.servers.some(
      (s) => s.serverId !== initial.serverId && s.label === name,
    ) === true;
  const eligible = parsed.entries.filter(
    (e) =>
      e.draft &&
      !e.error &&
      !collision(e.name) &&
      !skipped.includes(e.name) &&
      !saved.includes(e.name),
  );
  const patch = (value: Partial<McpDraft>) => {
    setDraft((d) => ({ ...d, ...value }));
    setIssue(undefined);
    setError((previous) => (previous === "conflict" ? previous : undefined));
  };
  function changeMode(next: "form" | "json") {
    if (mode === next) return;
    if (next === "json") {
      try {
        setJson(serializeMcpJson([draft]));
        setMode(next);
        setIssue(undefined);
      } catch (error) {
        setIssue(error instanceof McpConfigError ? error : new McpConfigError("value"));
      }
    } else {
      if (parsed.error) {
        setIssue(parsed.error);
        return;
      }
      if (parsed.entries.length !== 1) {
        setIssue(new McpConfigError("size"));
        return;
      }
      const entry = parsed.entries[0]!;
      if (!entry.draft || entry.error) {
        setIssue(entry.error);
        return;
      }
      const value = entry.draft;
      setDraft({
        ...value,
        serverId: draft.serverId,
        revision: draft.revision,
        ...(value.kind === "stdio"
          ? { url: draft.url, mode: draft.mode, oauth: draft.oauth, httpValues: draft.httpValues }
          : {
              command: draft.command,
              args: draft.args,
              cwd: draft.cwd,
              stdioValues: draft.stdioValues,
              ...(draft.maxBufferBytes === undefined
                ? {}
                : { maxBufferBytes: draft.maxBufferBytes }),
            }),
      });
      setMode(next);
      setIssue(undefined);
    }
  }
  function values(
    items: McpDraftValue[],
    update: (v: McpDraftValue[]) => void,
    field: "env" | "headers",
  ) {
    return (
      <fieldset className={styles.selection}>
        <legend>{t(field === "env" ? "serverEnvironment" : "serverHeaders")}</legend>
        {items.map((slot, index) => (
          <div className={styles.fieldLine} key={index}>
            <input
              className={styles.field}
              data-ui-field
              aria-label={t("serverValueName")}
              required
              maxLength={256}
              value={slot.name}
              onChange={(e) =>
                update(
                  items.map((v, i) =>
                    i === index ? { ...v, name: e.currentTarget.value, keep: false } : v,
                  ),
                )
              }
              disabled={busy}
            />
            <input
              className={styles.field}
              data-ui-field
              aria-label={t("serverValue")}
              type="password"
              autoComplete="new-password"
              maxLength={16384}
              placeholder={slot.keep ? t("serverKeepValue") : ""}
              value={slot.value}
              onChange={(e) =>
                update(
                  items.map((v, i) =>
                    i === index ? { ...v, value: e.currentTarget.value, keep: false } : v,
                  ),
                )
              }
              disabled={busy}
            />
            <button
              type="button"
              className={actions.button}
              aria-label={t("serverRemoveValue")}
              disabled={busy}
              onClick={() => update(items.filter((_, i) => i !== index))}
            >
              <X size={15} />
            </button>
          </div>
        ))}
        <div>
          <button
            type="button"
            className={actions.button}
            disabled={busy || items.length >= 64}
            onClick={() => update([...items, { name: "", value: "", keep: false }])}
          >
            <Plus size={15} />
            {t("serverAddValue")}
          </button>
        </div>
      </fieldset>
    );
  }
  function explain(error: McpConfigError) {
    return t(`mcpConfig_${error.code}`, { field: error.field });
  }
  async function reviewCurrent() {
    if (lock.current || !settings.readDetail) return;
    lock.current = true;
    setBusy(true);
    onBusy(true);
    setReviewError(false);
    try {
      const value = await settings.readDetail({ serverId: initial.serverId });
      if (!live.current) return;
      if (
        value.serverId !== initial.serverId ||
        !Number.isSafeInteger(value.revision) ||
        value.revision < 1
      )
        throw new Error();
      setCurrentDetail(value);
    } catch {
      if (live.current) setReviewError(true);
    } finally {
      lock.current = false;
      if (live.current) {
        setBusy(false);
        onBusy(false);
      }
    }
  }
  async function save() {
    if (lock.current || error === "conflict") return;
    let entries: McpJsonEntry[];
    try {
      if (mode === "form" && !draft.label.trim()) throw new McpConfigError("value", "name");
      entries =
        mode === "json" ? eligible : parseMcpJson(serializeMcpJson([draft]), admittedBaseline);
      if (mode === "json" && parsed.error) throw parsed.error;
      const invalid = entries.find((e) => e.error);
      if (invalid?.error) throw invalid.error;
      if (!entries.length) return;
      if (entries.some((e) => collision(e.name))) throw new McpConfigError("duplicate", "name");
    } catch (error) {
      setIssue(error instanceof McpConfigError ? error : new McpConfigError("value"));
      return;
    }
    lock.current = true;
    setBusy(true);
    onBusy(true);
    setError(undefined);
    setIssue(undefined);
    let latest = resultServers ?? servers,
      failed = false;
    for (const entry of entries) {
      const value = entry.draft!;
      // A form edit retains its exact identity; JSON additions get their own IDs.
      if (mode === "form") {
        value.serverId = draft.serverId;
        value.revision = draft.revision;
      }
      try {
        const prepared = [];
        for (const slot of value.kind === "stdio" ? value.stdioValues : value.httpValues) {
          if (!live.current) return;
          const name = value.kind === "stdio" ? slot.name : slot.name.toLowerCase();
          if (slot.keep && !slot.value) prepared.push({ name, source: { kind: "keep" as const } });
          else if (slot.value === "") prepared.push({ name, source: { kind: "empty" as const } });
          else {
            const setup = await settings.stageCredential({
              serverId: value.serverId,
              transport: value.kind,
              name,
              value: slot.value,
            });
            prepared.push({
              name,
              source: { kind: "credential" as const, setupId: setup.setupId },
            });
          }
        }
        if (!live.current) return;
        const result = await settings.saveServer({
          serverId: value.serverId,
          expectedRevision: value.revision,
          label: value.label.trim(),
          enabled: value.enabled,
          connectTimeoutMs: value.connectTimeoutMs,
          requestTimeoutMs: value.requestTimeoutMs,
          ...(value.protocolVersion === "auto" ? {} : { protocolVersion: value.protocolVersion }),
          transport:
            value.kind === "stdio"
              ? {
                  kind: "stdio",
                  command: value.command.trim(),
                  args: value.args,
                  cwd: value.cwd.trim(),
                  environment: prepared,
                  ...(value.maxBufferBytes === undefined
                    ? {}
                    : { maxBufferBytes: value.maxBufferBytes }),
                }
              : {
                  kind: "streamable_http",
                  url: value.url.trim(),
                  ...(value.mode === "auto" ? {} : { mode: value.mode }),
                  oauth: value.oauth,
                  headers: prepared,
                },
        });
        if (!live.current) return;
        latest = result.servers;
        setResultServers(latest);
        if (result.kind === "conflict") {
          setError("conflict");
          setCurrentDetail(undefined);
          failed = true;
          break;
        }
        setSaved((names) => [...names, entry.name]);
      } catch {
        if (live.current) setError("save");
        failed = true;
        break;
      }
    }
    lock.current = false;
    if (!live.current) return;
    setBusy(false);
    onBusy(false);
    if (!failed && latest)
      onSaved(latest, entries.length === 1 ? entries[0]!.draft!.serverId : undefined);
  }
  const auth = draft.oauth ? "browser" : draft.httpValues.length ? "headers" : "none";
  const issueToShow = issue ?? parsed.error;
  return (
    <form
      className={styles.form}
      data-ui-mcp-form={initial.revision === null ? "create" : "edit"}
      autoComplete="off"
      onSubmit={(e) => {
        e.preventDefault();
        void save();
      }}
    >
      <Segmented
        label={t("mcpConfigFormat")}
        value={mode}
        disabled={busy || saved.length > 0}
        onChange={changeMode}
        options={[
          { value: "form", label: t("mcpForm") },
          { value: "json", label: t("mcpJson") },
        ]}
      />
      {currentDetail ? (
        <section
          ref={review}
          tabIndex={-1}
          className={mcpStyles.review}
          data-ui-mcp-conflict-review
        >
          <h3>{t("mcpCurrentConfiguration")}</h3>
          <pre className={styles.code}>{serializeMcpJson([editMcpDraft(currentDetail)])}</pre>
          <p>{t("mcpDraftRetained")}</p>
        </section>
      ) : null}
      {mode === "form" ? (
        <>
          <label>
            {t("serverName")}
            <input
              className={styles.field}
              data-ui-field
              name="label"
              required
              maxLength={256}
              value={draft.label}
              onChange={(e) => patch({ label: e.currentTarget.value })}
              disabled={busy}
            />
          </label>
          <label>
            {t("serverType")}
            <Select
              name="transport"
              label={t("serverType")}
              value={draft.kind}
              disabled={busy}
              onValueChange={(value) => patch({ kind: value as McpDraft["kind"] })}
              options={[
                { value: "streamable_http", label: t("serverHttp") },
                { value: "stdio", label: t("serverLocal") },
              ]}
            />
          </label>
          {draft.kind === "streamable_http" ? (
            <>
              <label>
                {t("serverAddress")}
                <input
                  name="url"
                  className={styles.field}
                  data-ui-field
                  type="url"
                  required
                  maxLength={8192}
                  value={draft.url}
                  onChange={(e) => patch({ url: e.currentTarget.value })}
                  disabled={busy}
                />
              </label>
              <label>
                {t("serverAuth")}
                <Select
                  name="authentication"
                  label={t("serverAuth")}
                  value={auth}
                  disabled={busy}
                  onValueChange={(value) => {
                    if (draft.httpValues.length) headerCache.current = draft.httpValues;
                    patch({
                      oauth: value === "browser",
                      httpValues:
                        value === "headers"
                          ? headerCache.current.length
                            ? headerCache.current
                            : [{ name: "authorization", value: "", keep: false }]
                          : [],
                    });
                  }}
                  options={[
                    { value: "none", label: t("mcpAuthNone") },
                    { value: "headers", label: t("serverHeaders") },
                    { value: "browser", label: t("serverAuthBrowser") },
                  ]}
                />
              </label>
              {auth === "headers" || (draft.oauth && draft.httpValues.length)
                ? values(draft.httpValues, (httpValues) => patch({ httpValues }), "headers")
                : null}
            </>
          ) : (
            <>
              <label>
                {t("serverCommand")}
                <input
                  className={styles.field}
                  data-ui-field
                  name="command"
                  required
                  maxLength={8192}
                  value={draft.command}
                  onChange={(e) => patch({ command: e.currentTarget.value })}
                  disabled={busy}
                />
              </label>
              <fieldset className={styles.selection}>
                <legend>{t("serverArguments")}</legend>
                {draft.args.map((arg, index) => (
                  <div className={styles.fieldLine} key={index}>
                    <textarea
                      className={`${styles.field} ${styles.argumentField}`}
                      data-ui-field
                      rows={Math.min(5, arg.split("\n").length)}
                      name={`arg-${index}`}
                      aria-label={t("mcpArgument", { index: index + 1 })}
                      maxLength={8192}
                      value={arg}
                      onChange={(e) =>
                        patch({
                          args: draft.args.map((v, i) => (i === index ? e.currentTarget.value : v)),
                        })
                      }
                      disabled={busy}
                    />
                    <button
                      className={actions.button}
                      type="button"
                      disabled={busy}
                      aria-label={t("mcpRemoveArgument", { index: index + 1 })}
                      onClick={() => patch({ args: draft.args.filter((_, i) => i !== index) })}
                    >
                      <X size={15} />
                    </button>
                  </div>
                ))}
                <div>
                  <button
                    className={actions.button}
                    type="button"
                    disabled={busy || draft.args.length >= 64}
                    onClick={() => patch({ args: [...draft.args, ""] })}
                  >
                    <Plus size={15} />
                    {t("mcpAddArgument")}
                  </button>
                </div>
              </fieldset>
              {values(draft.stdioValues, (stdioValues) => patch({ stdioValues }), "env")}
            </>
          )}
          <Disclosure className={styles.disclosure}>
            <DisclosureTrigger>{t("serverAdvanced")}</DisclosureTrigger>
            <div className={styles.disclosureFields}>
              {draft.kind === "streamable_http" ? (
                <label>
                  {t("mcpRemoteTransport")}
                  <Select
                    name="remoteTransport"
                    label={t("mcpRemoteTransport")}
                    value={draft.mode}
                    disabled={busy}
                    onValueChange={(value) =>
                      patch({
                        mode: value as McpDraft["mode"],
                        ...(value === "sse" ? { protocolVersion: "legacy" as const } : {}),
                      })
                    }
                    options={[
                      { value: "auto", label: t("mcpAutomatic") },
                      { value: "streamable_http", label: "Streamable HTTP" },
                      { value: "sse", label: t("mcpLegacySse") },
                    ]}
                  />
                </label>
              ) : (
                <label>
                  {t("serverCwd")}
                  <input
                    className={styles.field}
                    data-ui-field
                    name="cwd"
                    maxLength={8192}
                    value={draft.cwd}
                    placeholder={t("mcpDefaultCwd")}
                    onChange={(e) => patch({ cwd: e.currentTarget.value })}
                    disabled={busy}
                  />
                </label>
              )}
              {draft.kind === "stdio" || draft.mode !== "sse" ? (
                <label>
                  {t("mcpProtocol")}
                  <Select
                    name="protocolVersion"
                    label={t("mcpProtocol")}
                    value={draft.protocolVersion}
                    disabled={busy}
                    onValueChange={(value) =>
                      patch({ protocolVersion: value as McpDraft["protocolVersion"] })
                    }
                    options={[
                      { value: "auto", label: t("mcpAutomatic") },
                      { value: "legacy", label: t("mcpLegacyProtocol") },
                      { value: "2026-07-28", label: "2026-07-28" },
                    ]}
                  />
                </label>
              ) : null}
              <div className={styles.fieldLine}>
                {(["connectTimeoutMs", "requestTimeoutMs"] as const).map((key) => (
                  <label key={key}>
                    {t(key === "connectTimeoutMs" ? "serverConnectTimeout" : "serverTimeout")}
                    <input
                      className={styles.field}
                      data-ui-field
                      name={key}
                      type="number"
                      required
                      min={0.01}
                      max={120}
                      step="any"
                      value={draft[key] / 1000}
                      onChange={(e) => patch({ [key]: Number(e.currentTarget.value) * 1000 })}
                      disabled={busy}
                    />
                  </label>
                ))}
              </div>
            </div>
          </Disclosure>
          <label className={styles.toggleRow}>
            <Switch
              checked={draft.enabled}
              onChange={(e) => patch({ enabled: e.currentTarget.checked })}
              disabled={busy}
            />
            {t("enableAfterSaving")}
          </label>
        </>
      ) : (
        <>
          {singleJson ? (
            <label>
              {t("serverName")}
              <input
                className={styles.field}
                data-ui-field
                name="label"
                required
                maxLength={256}
                value={draft.label}
                onChange={(e) => patch({ label: e.currentTarget.value })}
                disabled={busy}
              />
            </label>
          ) : null}
          <label>
            {t("mcpJsonConfig")}
            <textarea
              className={`${styles.field} ${styles.jsonField}`}
              data-ui-field
              name="mcpJson"
              spellCheck={false}
              maxLength={262144}
              value={json}
              onChange={(e) => {
                setJson(e.currentTarget.value);
                setIssue(undefined);
                setError((previous) => (previous === "conflict" ? previous : undefined));
                setSkipped([]);
              }}
              disabled={busy}
              aria-describedby={jsonHint}
            />
          </label>
          <p id={jsonHint} className={`${styles.muted} ${mcpStyles.jsonHint}`}>
            {t(initial.revision === null ? "mcpJsonHint" : "mcpJsonKeepHint")}
          </p>
          {parsed.entries.length ? (
            <ul className={styles.list} data-ui-mcp-import-preview>
              {parsed.entries.map((entry, index) => (
                <li key={`${entry.name}-${index}`} className={styles.row}>
                  <div className={styles.rowMain}>
                    <strong>{entry.name}</strong>
                    <span
                      className={entry.error || collision(entry.name) ? styles.error : undefined}
                    >
                      {saved.includes(entry.name)
                        ? t("mcpImported")
                        : entry.error
                          ? explain(entry.error)
                          : collision(entry.name)
                            ? t("mcpNameExists")
                            : entry.draft?.kind === "stdio"
                              ? entry.draft.command
                              : entry.draft?.url}
                    </span>
                  </div>
                  {parsed.entries.length > 1 &&
                  entry.draft &&
                  !saved.includes(entry.name) &&
                  !collision(entry.name) ? (
                    <Switch
                      checked={!skipped.includes(entry.name)}
                      aria-label={t("mcpImportName", { name: entry.name })}
                      disabled={busy}
                      onChange={(e) =>
                        setSkipped((names) =>
                          e.currentTarget.checked
                            ? names.filter((n) => n !== entry.name)
                            : [...names, entry.name],
                        )
                      }
                    />
                  ) : null}
                </li>
              ))}
            </ul>
          ) : null}
        </>
      )}
      <footer className={mcpStyles.footer}>
        {issueToShow ? (
          <p className={styles.error} role="alert">
            {explain(issueToShow)}
          </p>
        ) : null}
        {error && !currentDetail ? (
          <p className={styles.error} data-ui-mcp-error role="alert">
            {t(error === "conflict" ? "serverConflict" : "serverSaveFailed")}
          </p>
        ) : null}
        {reviewError ? (
          <p className={styles.error} role="alert">
            {t("serverRequestFailed")}
          </p>
        ) : null}
        <button
          type="button"
          className={actions.button}
          data-variant="quiet"
          disabled={busy}
          onClick={onCancel}
        >
          {t("cancel")}
        </button>
        {error === "conflict" &&
        !currentDetail &&
        settings.readDetail &&
        initial.revision !== null ? (
          <button
            type="button"
            className={actions.button}
            data-primary="true"
            disabled={busy}
            onClick={() => void reviewCurrent()}
          >
            {t("mcpReviewCurrent")}
          </button>
        ) : null}
        {error === "conflict" && currentDetail ? (
          <button
            type="button"
            className={actions.button}
            data-primary="true"
            disabled={busy}
            onClick={() => {
              setAdmittedBaseline(editMcpDraft(currentDetail));
              setDraft((value) => ({ ...value, revision: currentDetail.revision }));
              setCurrentDetail(undefined);
              setReviewError(false);
              setError(undefined);
            }}
          >
            {t("mcpAcceptRevision")}
          </button>
        ) : null}
        {error !== "conflict" ? (
          <button
            type="submit"
            className={actions.button}
            data-primary="true"
            disabled={
              busy ||
              (mode === "form" && !dirty) ||
              (mode === "json" && (eligible.length === 0 || !!parsed.error))
            }
          >
            {t(
              busy
                ? "serverSaving"
                : initial.revision !== null
                  ? "serverSave"
                  : mode === "json"
                    ? "mcpImportServers"
                    : draft.enabled
                      ? "mcpSaveConnect"
                      : "serverSave",
              { count: eligible.length },
            )}
          </button>
        ) : null}
      </footer>
    </form>
  );
}
