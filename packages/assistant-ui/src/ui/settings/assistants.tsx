import { AssistantCapabilities } from "./assistant-capabilities.js";
import type { Client } from "../../client/contracts.js";
import { AssistantAvatar } from "../assistant-avatar/index.js";
import { AssistantAvatarPicker } from "../assistant-avatar/picker.js";
import { MemoryPanel } from "./memory.js";
import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { ArrowLeft, Archive, ChevronRight, FileExport, FileImport, Plus } from "../icons/index.js";
import {
  isAssistantLibrary,
  ASSISTANT_AVATAR_IDS,
  assistantAvatarId,
  DEFAULT_ASSISTANT_TOOL_PREFERENCES,
  isSaveAssistantResult,
  type AssistantDefinition,
  type AssistantProfile,
  type SaveAssistantRequest,
} from "@wanex/assistant/assistants";
import type { Snapshot } from "../../application/model.js";
import type { DispatchActionResult } from "../shared/action.js";
import { conversationModelEndpoints } from "../../application/conversation/endpoints.js";
import { useAppTranslation } from "../../i18n/provider.js";
import { ConfirmDialog } from "../primitives/confirm-dialog.js";
import { Select } from "../primitives/select.js";
import { Switch } from "../primitives/switch.js";
import { cx } from "../cx.js";
import buttons from "../primitives/styles.module.css";
import shared from "../shared/styles.module.css";
import styles from "./assistants.module.css";

export type SettingsNavigationGuard = { current: ((next: () => void) => void) | undefined };

const emptyDefinition: AssistantDefinition = {
  name: "",
  description: "",
  identity: "",
  workingRules: "",
  access: "workspace",
  toolPreferences: { ...DEFAULT_ASSISTANT_TOOL_PREFERENCES },
};
function edit(profile: AssistantProfile): SaveAssistantRequest {
  const { id, revision, archived, updatedAt: _at, ...definition } = profile;
  return { id, expectedRevision: revision, archived, definition };
}

export function AssistantsSection({
  client,
  snapshot,
  dispatch,
  navigationGuard,
  initialCreate = false,
  returnLabel,
  onDone,
  onStartConversation,
}: {
  readonly client?: Pick<Client, "skillLibrary" | "mcpSettings">;
  readonly snapshot: Snapshot;
  readonly dispatch: DispatchActionResult;
  readonly navigationGuard: SettingsNavigationGuard;
  readonly initialCreate?: boolean;
  readonly returnLabel?: string;
  readonly onDone?: (profile: AssistantProfile | undefined) => void;
  readonly onStartConversation?: (profile: AssistantProfile) => void;
}): ReactNode {
  const { t } = useAppTranslation("assistants");
  const [profiles, setProfiles] = useState<readonly AssistantProfile[]>([]);
  const [available, setAvailable] = useState<boolean>();
  const [loading, setLoading] = useState(true);
  const [draft, setDraft] = useState<SaveAssistantRequest>();
  const [baseline, setBaseline] = useState<string>();
  const [tab, setTab] = useState<"config" | "capabilities" | "memory">("config");
  const [query, setQuery] = useState("");
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<"saved" | "conflict">();
  const [error, setError] = useState<"loadFailed" | "saveFailed" | "importFailed">();
  const [conflict, setConflict] = useState<AssistantProfile | null>();
  const [leave, setLeave] = useState<{ run: () => void }>();
  const [archiving, setArchiving] = useState<AssistantProfile>();
  const [importUndo, setImportUndo] = useState<{ id: string; before: string; after: string }>();
  const memoryGuard = useRef<SettingsNavigationGuard["current"]>(undefined);
  const live = useRef(true);
  const draftRef = useRef(draft);
  draftRef.current = draft;
  const dirtyRef = useRef(false);
  dirtyRef.current = draft !== undefined && JSON.stringify(draft) !== baseline;
  const busyRef = useRef(false);
  const dispatchRef = useRef(dispatch);
  dispatchRef.current = dispatch;
  const nameField = useRef<HTMLInputElement>(null);
  useLayoutEffect(() => {
    if (draft?.id) nameField.current?.focus({ preventScroll: true });
  }, [draft?.id]);
  const heading = useRef<HTMLHeadingElement>(null);
  const importInput = useRef<HTMLInputElement>(null);
  const modelEndpoints = conversationModelEndpoints(snapshot, false);
  const selectedEndpoint = modelEndpoints.find(
    (endpoint) => endpoint.id === draft?.definition.modelEndpointId,
  );
  const reasoningOptions = selectedEndpoint?.model.reasoning?.options ?? [];

  async function load(): Promise<void> {
    setLoading(true);
    setError(undefined);
    try {
      const result = await dispatchRef.current({ type: "list-assistants" });
      if (!live.current) return;
      if (
        result?.ok &&
        result.output?.kind === "web.assistant-library" &&
        isAssistantLibrary(result.output.result)
      ) {
        setProfiles(result.output.result.assistants);
        setAvailable(result.output.result.available);
        if (initialCreate && !draftRef.current) open(undefined, result.output.result.assistants);
      } else setError("loadFailed");
    } catch {
      if (live.current) setError("loadFailed");
    } finally {
      if (live.current) setLoading(false);
    }
  }
  useEffect(() => {
    live.current = true;
    void load();
    return () => {
      live.current = false;
    };
  }, []);
  useLayoutEffect(() => {
    const guard = (next: () => void) => {
      if (busyRef.current) return;
      const afterMemory = () => {
        if (dirtyRef.current) setLeave({ run: next });
        else next();
      };
      if (memoryGuard.current) memoryGuard.current(afterMemory);
      else afterMemory();
    };
    navigationGuard.current = guard;
    return () => {
      if (navigationGuard.current === guard) navigationGuard.current = undefined;
    };
  }, [navigationGuard]);

  function open(profile?: AssistantProfile, library = profiles): void {
    const next =
      profile === undefined
        ? {
            id: `asst_${crypto.randomUUID()}`,
            expectedRevision: null,
            definition: {
              ...emptyDefinition,
              avatarId:
                ASSISTANT_AVATAR_IDS.find(
                  (id) => !library.some((item) => assistantAvatarId(item.id, item.avatarId) === id),
                ) ?? ASSISTANT_AVATAR_IDS[library.length % ASSISTANT_AVATAR_IDS.length]!,
            },
            archived: false,
          }
        : edit(profile);
    setDraft(next);
    setBaseline(JSON.stringify(next));
    setTab("config");
    setNotice(undefined);
    setError(undefined);
    setConflict(undefined);
    setImportUndo(undefined);
  }
  function go(next: () => void): void {
    navigationGuard.current?.(next);
  }
  function change<K extends keyof AssistantDefinition>(
    key: K,
    value: AssistantDefinition[K],
  ): void {
    if (key === "workingRules") setImportUndo(undefined);
    setDraft((current) =>
      current === undefined
        ? undefined
        : { ...current, definition: { ...current.definition, [key]: value } },
    );
    setNotice(undefined);
  }
  async function save(request: SaveAssistantRequest): Promise<void> {
    if (busyRef.current) return;
    busyRef.current = true;
    setBusy(true);
    setError(undefined);
    setNotice(undefined);
    try {
      const response = await dispatchRef.current({ type: "save-assistant", input: request });
      if (!live.current) return;
      if (
        !response?.ok ||
        response.output?.kind !== "web.assistant-library" ||
        !isSaveAssistantResult(response.output.result)
      ) {
        setError("saveFailed");
        return;
      }
      const result = response.output.result;
      if (result.kind === "assistant.conflict") {
        setArchiving(undefined);
        setConflict(result.current);
        setNotice("conflict");
        return;
      }
      setProfiles((current) => [
        ...current.filter((item) => item.id !== result.assistant.id),
        result.assistant,
      ]);
      if (result.assistant.archived) {
        setDraft(undefined);
        setBaseline(undefined);
      } else {
        const next = edit(result.assistant);
        setDraft(next);
        setBaseline(JSON.stringify(next));
      }
      setArchiving(undefined);
      setNotice("saved");
      setImportUndo(undefined);
      onDone?.(result.assistant);
    } catch {
      if (live.current) setError("saveFailed");
    } finally {
      busyRef.current = false;
      if (live.current) setBusy(false);
    }
  }
  async function importRules(file: File | undefined): Promise<void> {
    if (!file || busyRef.current) return;
    const captured = draftRef.current;
    try {
      if (file.size > 65_536 || !/\.(md|markdown)$/iu.test(file.name))
        throw new Error("Invalid rule file");
      const text = new TextDecoder("utf-8", { fatal: true }).decode(await file.arrayBuffer());
      if (text.length > 32_000 || /[\u0000-\u0008\u000b\u000c\u000e-\u001f]/u.test(text))
        throw new Error("Invalid rule text");
      if (captured && live.current && draftRef.current === captured) {
        change("workingRules", text);
        setImportUndo({ id: captured.id, before: captured.definition.workingRules, after: text });
        setError(undefined);
      }
    } catch {
      if (live.current) setError("importFailed");
    }
  }
  function exportRules(): void {
    if (!draft) return;
    const url = URL.createObjectURL(
      new Blob([draft.definition.workingRules], { type: "text/markdown;charset=utf-8" }),
    );
    const link = document.createElement("a");
    link.href = url;
    link.download = "AGENTS.md";
    link.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }
  const row = (profile: AssistantProfile) => (
    <li key={profile.id}>
      <button
        type="button"
        className={styles.row}
        onClick={() => open(profile)}
        data-ui-assistant-open={profile.id}
      >
        <AssistantAvatar identity={profile.id} avatarId={profile.avatarId} size={48} />
        <span className={styles.copy}>
          <strong>{profile.name}</strong>
          {profile.description ? <small>{profile.description}</small> : null}
        </span>
        <ChevronRight size={16} aria-hidden="true" />
      </button>
    </li>
  );
  const visible = profiles.filter(
    (item) =>
      !query ||
      `${item.name} ${item.description}`.toLocaleLowerCase().includes(query.toLocaleLowerCase()),
  );
  const active = visible.filter((item) => !item.archived);
  const archived = visible.filter((item) => item.archived);
  const selected = draft === undefined ? undefined : profiles.find((item) => item.id === draft.id);
  const dirty = dirtyRef.current;
  const instructionsTooLarge =
    draft !== undefined &&
    new TextEncoder().encode(draft.definition.identity + draft.definition.workingRules).byteLength >
      49_152;
  return (
    <section
      className={cx(styles.root, draft !== undefined && styles.editor)}
      data-ui-assistant-settings
      aria-busy={busy}
    >
      {draft === undefined ? (
        <>
          <header className={styles.heading}>
            <div>
              <h2 ref={heading} tabIndex={-1}>
                {t("assistants")}
              </h2>
            </div>
            <button
              className={buttons.button}
              data-variant="primary"
              type="button"
              disabled={loading || available === false}
              onClick={() => open()}
              data-ui-action="new-assistant"
            >
              <Plus size={16} />
              {t("newAssistant")}
            </button>
          </header>
          {loading ? (
            <p role="status">{t("loading")}</p>
          ) : available === false ? (
            <p className={styles.hint}>{t("unavailable")}</p>
          ) : (
            <>
              {profiles.length ? (
                <div className={styles.search}>
                  <input
                    data-ui-field
                    aria-label={t("search")}
                    placeholder={t("search")}
                    value={query}
                    onChange={(event) => setQuery(event.target.value)}
                  />
                </div>
              ) : null}
              <ul className={styles.list}>{active.map(row)}</ul>
              {!active.length ? (
                <p className={styles.hint}>{t(query ? "noMatches" : "empty")}</p>
              ) : null}
              {archived.length ? (
                <details className={styles.archived}>
                  <summary>{t("archived")}</summary>
                  <ul className={styles.list}>{archived.map(row)}</ul>
                </details>
              ) : null}
            </>
          )}
        </>
      ) : (
        <>
          <button
            className={cx(buttons.button, styles.back)}
            data-variant="quiet"
            type="button"
            disabled={busy}
            onClick={() =>
              go(() => {
                if (onDone) onDone(undefined);
                else {
                  setDraft(undefined);
                  setNotice(undefined);
                }
              })
            }
          >
            <ArrowLeft size={16} />
            {returnLabel ?? t("allAssistants")}
          </button>
          <div className={styles.profile}>
            <AssistantAvatarPicker
              key={draft.id}
              identity={draft.id}
              avatarId={draft.definition.avatarId}
              disabled={busy}
              onChange={(id) => change("avatarId", id)}
            />
            <div className={styles.copy}>
              <h2>{draft.definition.name || t("newAssistant")}</h2>
              {draft.definition.description ? <p>{draft.definition.description}</p> : null}
            </div>
            {selected ? (
              <>
                {onStartConversation && !selected.archived ? (
                  <button
                    type="button"
                    className={buttons.button}
                    data-ui-action="assistant-start-conversation"
                    disabled={busy}
                    onClick={() => go(() => onStartConversation(selected))}
                  >
                    {t("startConversation")}
                  </button>
                ) : null}
                <button
                  type="button"
                  className={shared["icon-button"]}
                  disabled={busy}
                  aria-label={t(selected.archived ? "restore" : "archive")}
                  title={t(selected.archived ? "restore" : "archive")}
                  onClick={() =>
                    go(() => {
                      if (selected.archived) void save({ ...edit(selected), archived: false });
                      else {
                        open(selected);
                        setArchiving(selected);
                      }
                    })
                  }
                >
                  <Archive size={18} />
                </button>
              </>
            ) : null}
          </div>
          <div className={styles.tabs} role="tablist" aria-label={t("assistants")}>
            {(draft.expectedRevision === null
              ? (["config", "capabilities"] as const)
              : (["config", "capabilities", "memory"] as const)
            ).map((id, index, ids) => (
              <button
                key={id}
                id={`assistant-tab-${id}`}
                role="tab"
                type="button"
                className={styles.tab}
                aria-selected={tab === id}
                aria-controls={`assistant-panel-${id}`}
                tabIndex={tab === id ? 0 : -1}
                onClick={() => {
                  if (memoryGuard.current) memoryGuard.current(() => setTab(id));
                  else setTab(id);
                }}
                onKeyDown={(event) => {
                  if (
                    event.key === "ArrowLeft" ||
                    event.key === "ArrowRight" ||
                    event.key === "Home" ||
                    event.key === "End"
                  ) {
                    event.preventDefault();
                    const next =
                      event.key === "Home"
                        ? ids[0]!
                        : event.key === "End"
                          ? ids.at(-1)!
                          : ids[
                              (index + (event.key === "ArrowRight" ? 1 : ids.length - 1)) %
                                ids.length
                            ]!;
                    const move = () => {
                      setTab(next);
                      document.getElementById(`assistant-tab-${next}`)?.focus();
                    };
                    if (memoryGuard.current) memoryGuard.current(move);
                    else move();
                  }
                }}
              >
                {t(id)}
              </button>
            ))}
          </div>
          {tab === "memory" ? (
            <div role="tabpanel" id="assistant-panel-memory" aria-labelledby="assistant-tab-memory">
              <MemoryPanel
                key={draft.id}
                scope={{ kind: "assistant", id: draft.id }}
                dispatch={dispatch}
                navigationGuard={memoryGuard}
              />
            </div>
          ) : (
            <form
              onSubmit={(event) => {
                event.preventDefault();
                if (draft.definition.name.trim()) void save(draft);
              }}
            >
              <div
                role="tabpanel"
                id="assistant-panel-config"
                aria-labelledby="assistant-tab-config"
                hidden={tab !== "config"}
              >
                <div className={styles.fields}>
                  <label className={styles.field}>
                    <span>{t("name")}</span>
                    <input
                      data-ui-field
                      ref={nameField}
                      name="assistantName"
                      required
                      maxLength={80}
                      value={draft.definition.name}
                      disabled={busy}
                      onChange={(event) => change("name", event.target.value)}
                    />
                  </label>
                  <div className={styles.field}>
                    <span>{t("model")}</span>
                    <Select
                      label={t("model")}
                      value={draft.definition.modelEndpointId ?? "default"}
                      disabled={busy}
                      onValueChange={(value) => {
                        if (value === (draft.definition.modelEndpointId ?? "default")) return;
                        const {
                          modelEndpointId: _old,
                          reasoningOptionId: _reasoning,
                          ...definition
                        } = draft.definition;
                        setDraft({
                          ...draft,
                          definition: {
                            ...definition,
                            ...(value === "default" ? {} : { modelEndpointId: value }),
                          },
                        });
                        setNotice(undefined);
                      }}
                      options={[
                        { value: "default", label: t("defaultModel") },
                        ...(draft.definition.modelEndpointId &&
                        !modelEndpoints.some(
                          (endpoint) => endpoint.id === draft.definition.modelEndpointId,
                        )
                          ? [
                              {
                                value: draft.definition.modelEndpointId,
                                label: t("modelUnavailable"),
                              },
                            ]
                          : []),
                        ...modelEndpoints.map((endpoint) => ({
                          value: endpoint.id,
                          label: endpoint.model.id,
                        })),
                      ]}
                    />
                  </div>
                  <label className={cx(styles.field, styles.wide)}>
                    <span>{t("description")}</span>
                    <input
                      data-ui-field
                      maxLength={240}
                      value={draft.definition.description}
                      disabled={busy}
                      onChange={(event) => change("description", event.target.value)}
                    />
                  </label>
                  <label className={cx(styles.field, styles.wide)}>
                    <span>{t("identity")}</span>
                    <textarea
                      data-ui-field
                      rows={4}
                      maxLength={16_000}
                      value={draft.definition.identity}
                      disabled={busy}
                      onChange={(event) => change("identity", event.target.value)}
                    />
                    <small className={styles.hint}>{t("identityHint")}</small>
                  </label>
                  <div className={cx(styles.field, styles.wide)}>
                    <div className={styles.rulesHeading}>
                      <label htmlFor="assistant-rules">{t("rules")}</label>
                      <div className={styles.rulesActions}>
                        <button
                          type="button"
                          className={buttons.button}
                          data-variant="quiet"
                          disabled={busy}
                          onClick={() => importInput.current?.click()}
                        >
                          <FileImport size={16} />
                          {t("importRules")}
                        </button>
                        <button
                          type="button"
                          className={buttons.button}
                          data-variant="quiet"
                          onClick={exportRules}
                        >
                          <FileExport size={16} />
                          {t("exportRules")}
                        </button>
                      </div>
                    </div>
                    <textarea
                      data-ui-field
                      id="assistant-rules"
                      rows={8}
                      maxLength={32_000}
                      value={draft.definition.workingRules}
                      disabled={busy}
                      onChange={(event) => change("workingRules", event.target.value)}
                    />
                    {importUndo &&
                    importUndo.id === draft.id &&
                    importUndo.after === draft.definition.workingRules ? (
                      <div className={styles.importStatus} role="status">
                        <span>{t("rulesImported")}</span>
                        <button
                          type="button"
                          disabled={busy}
                          onClick={() => {
                            if (
                              draftRef.current?.id === importUndo.id &&
                              draftRef.current.definition.workingRules === importUndo.after
                            )
                              change("workingRules", importUndo.before);
                          }}
                        >
                          {t("undoImport")}
                        </button>
                      </div>
                    ) : null}
                    <small className={styles.hint}>{t("rulesSource")}</small>
                    {instructionsTooLarge ? (
                      <p className={styles.error} role="alert">
                        {t("rulesTooLarge")}
                      </p>
                    ) : null}
                    <input
                      ref={importInput}
                      type="file"
                      accept=".md,.markdown,text/markdown"
                      className={styles.hidden}
                      onChange={(event) => {
                        void importRules(event.target.files?.[0]);
                        event.target.value = "";
                      }}
                    />
                  </div>
                </div>
              </div>
              <div
                role="tabpanel"
                id="assistant-panel-capabilities"
                aria-labelledby="assistant-tab-capabilities"
                hidden={tab !== "capabilities"}
              >
                <div className={styles.capabilities}>
                  <div className={styles.setting}>
                    <span>{t("access")}</span>
                    <Select
                      label={t("access")}
                      value={draft.definition.access}
                      disabled={busy}
                      onValueChange={(value) =>
                        change("access", value === "read_only" ? "read_only" : "workspace")
                      }
                      options={[
                        { value: "workspace", label: t("workspace") },
                        { value: "read_only", label: t("readOnly") },
                      ]}
                    />
                  </div>
                  <div className={styles.setting}>
                    <span>{t("reasoning")}</span>
                    <Select
                      label={t("reasoning")}
                      value={draft.definition.reasoningOptionId ?? "automatic"}
                      disabled={busy || reasoningOptions.length === 0}
                      onValueChange={(value) =>
                        change("reasoningOptionId", value === "automatic" ? undefined : value)
                      }
                      options={[
                        {
                          value: "automatic",
                          label:
                            draft.definition.modelEndpointId === undefined
                              ? t("reasoningFollowsDefault")
                              : reasoningOptions.length === 0
                                ? t("reasoningUnavailable")
                                : t("reasoningAutomatic"),
                        },
                        ...reasoningOptions.map((option) => ({
                          value: option.id,
                          label: String(option.value),
                        })),
                      ]}
                    />
                  </div>
                  <fieldset className={styles.capabilityFieldset}>
                    <legend>{t("tools")}</legend>
                    {(
                      [
                        ["workspaceRead", "workspaceRead"],
                        ["workspaceWrite", "workspaceWrite"],
                        ["workspaceExecute", "workspaceExecute"],
                        ["delegation", "delegation"],
                      ] as const
                    ).map(([key, label]) => (
                      <label key={key} className={styles.capabilityToggle}>
                        <span>{t(label)}</span>
                        <Switch
                          data-ui-assistant-tool={key}
                          checked={
                            (draft.definition.toolPreferences ??
                              DEFAULT_ASSISTANT_TOOL_PREFERENCES)[key]
                          }
                          disabled={
                            busy ||
                            (draft.definition.access === "read_only" &&
                              (key === "workspaceWrite" || key === "workspaceExecute"))
                          }
                          onChange={(event) =>
                            setDraft({
                              ...draft,
                              definition: {
                                ...draft.definition,
                                toolPreferences: {
                                  ...DEFAULT_ASSISTANT_TOOL_PREFERENCES,
                                  ...draft.definition.toolPreferences,
                                  [key]: event.target.checked,
                                },
                              },
                            })
                          }
                        />
                      </label>
                    ))}
                  </fieldset>
                  {client ? <AssistantCapabilities client={client} definition={draft.definition} disabled={busy} onChange={definition => setDraft({ ...draft, definition })}/> : null}
                  <p className={styles.hint}>{t("accessHint")}</p>
                </div>
              </div>
              {notice === "conflict" ? (
                <div className={styles.notice} role="status">
                  <p>{t("conflict")}</p>
                  <button
                    className={buttons.button}
                    type="button"
                    onClick={() =>
                      go(() => {
                        if (conflict) {
                          setProfiles((current) => [
                            ...current.filter((item) => item.id !== conflict.id),
                            conflict,
                          ]);
                          open(conflict);
                        } else setDraft(undefined);
                      })
                    }
                  >
                    {t("loadSaved")}
                  </button>
                </div>
              ) : null}
              <div className={styles.footer} data-ui-form-actions>
                <span role="status">{notice === "saved" ? t("saved") : ""}</span>
                <button
                  type="button"
                  className={buttons.button}
                  data-variant="quiet"
                  disabled={busy}
                  onClick={() =>
                    go(() => {
                      if (onDone) onDone(undefined);
                      else if (selected) open(selected);
                      else setDraft(undefined);
                    })
                  }
                >
                  {t("cancel")}
                </button>
                <button
                  type="submit"
                  className={buttons.button}
                  data-variant="primary"
                  disabled={busy || !dirty || instructionsTooLarge || !draft.definition.name.trim()}
                  aria-busy={busy}
                  data-ui-action="save-assistant"
                >
                  {t(busy ? "saving" : "save")}
                </button>
              </div>
            </form>
          )}
        </>
      )}
      {error ? (
        <div className={styles.error} role="alert">
          {t(error)}
          {error === "loadFailed" ? (
            <button type="button" className={buttons.button} onClick={() => void load()}>
              {t("retry")}
            </button>
          ) : null}
        </div>
      ) : null}
      {leave ? (
        <ConfirmDialog
          open
          title={t("discardTitle")}
          description={t("discardHint")}
          confirmLabel={t("discard")}
          cancelLabel={t("keepEditing")}
          tone="danger"
          onConfirm={() => {
            const next = leave.run;
            setLeave(undefined);
            dirtyRef.current = false;
            next();
          }}
          onCancel={() => setLeave(undefined)}
        />
      ) : null}
      {archiving ? (
        <ConfirmDialog
          open
          title={t("archiveConfirm")}
          description={t("archiveHint")}
          confirmLabel={t("archive")}
          cancelLabel={t("cancel")}
          busy={busy}
          onConfirm={() => void save({ ...edit(archiving), archived: true })}
          onCancel={() => setArchiving(undefined)}
        />
      ) : null}
    </section>
  );
}
