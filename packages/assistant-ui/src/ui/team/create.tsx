import { AssistantAvatar } from "../assistant-avatar/index.js";
import { Segmented } from "../primitives/segmented.js";
import { Select } from "../primitives/select.js";
import { AlertDialog as Dialog } from "@base-ui/react/alert-dialog";
import { useEffect, useRef, useState, type ReactNode } from "react";
import { Plus, X } from "../icons/index.js";
import { isAssistantLibrary, type AssistantProfile } from "@wanex/assistant/assistants";
import type { Snapshot } from "../../application/model.js";
import type { DispatchActionResult } from "../shared/action.js";
import { useAppTranslation } from "../../i18n/provider.js";
import { PortalContainerProvider, usePortalContainer } from "../primitives/portal.js";
import { AssistantsSection, type SettingsNavigationGuard } from "../settings/assistants.js";
import primitive from "../primitives/styles.module.css";
import shared from "../shared/styles.module.css";
import styles from "../settings/assistants.module.css";
import groupStyles from "./styles.module.css";

export function TeamCreateDialog({
  snapshot,
  dispatch,
  onClose,
  onCreated,
}: {
  readonly snapshot: Snapshot;
  readonly dispatch: DispatchActionResult;
  readonly onClose: () => void;
  readonly onCreated: (mode: "discussion" | "coordinated") => void;
}): ReactNode {
  const { t } = useAppTranslation("assistants");
  const { t: controls } = useAppTranslation("controls");
  const [profiles, setProfiles] = useState<readonly AssistantProfile[]>([]);
  const [selected, setSelected] = useState<readonly string[]>([]);
  const [title, setTitle] = useState("");
  const [mode, setMode] = useState<"discussion" | "coordinated">(() =>
    snapshot.team.availability?.capabilities.canCreateCoordinated ? "coordinated" : "discussion",
  );
  const [query, setQuery] = useState("");
  const [nameTouched, setNameTouched] = useState(false);
  const [coordinator, setCoordinator] = useState<string>();
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<"loadFailed" | "createFailed">();
  const [busy, setBusy] = useState(false);
  const [inline, setInline] = useState(false);
  const [dialogOpen, setDialogOpen] = useState(true);
  const afterClose = useRef<(() => void) | undefined>(undefined);
  const [container, setContainer] = useState<HTMLDivElement | null>(null);
  const parentPortal = usePortalContainer();
  const name = useRef<HTMLInputElement>(null);
  const newButton = useRef<HTMLButtonElement>(null);
  const guard = useRef<SettingsNavigationGuard["current"]>(undefined);
  const admission = useRef<{ body: string; key: string } | undefined>(undefined);
  const submitting = useRef(false);
  const live = useRef(true);
  const dispatchRef = useRef(dispatch);
  dispatchRef.current = dispatch;
  async function load(): Promise<void> {
    setLoading(true);
    setError(undefined);
    try {
      const result = await dispatchRef.current({ type: "list-assistants" });
      if (!live.current) return;
      if (
        result?.ok &&
        result.output?.kind === "web.assistant-library" &&
        isAssistantLibrary(result.output.result) &&
        result.output.result.available
      )
        setProfiles(result.output.result.assistants);
      else setError("loadFailed");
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
  function close(): void {
    if (submitting.current) return;
    if (inline) {
      if (guard.current) guard.current(() => setInline(false));
      else setInline(false);
    } else retire(onClose);
  }
  function retire(done: () => void): void {
    if (afterClose.current) return;
    afterClose.current = done;
    setDialogOpen(false);
  }
  const choices = profiles.filter((profile) => !profile.archived);
  const chosen = selected
    .map((id) => choices.find((profile) => profile.id === id))
    .filter((profile): profile is AssistantProfile => profile !== undefined);
  const lead = chosen.find((profile) => profile.id === coordinator) ?? chosen[0];
  const modeAllowed =
    mode === "discussion"
      ? snapshot.team.availability?.capabilities.canCreateDiscussion
      : snapshot.team.availability?.capabilities.canCreateCoordinated;
  const valid =
    modeAllowed &&
    chosen.length >= 2 &&
    chosen.length === selected.length &&
    title.trim().length > 0;
  const filtered = choices.filter((profile) =>
    `${profile.name} ${profile.description ?? ""}`
      .toLocaleLowerCase()
      .includes(query.trim().toLocaleLowerCase()),
  );
  async function submit(): Promise<void> {
    if (!valid || submitting.current || afterClose.current) return;
    const ordered =
      mode === "coordinated" && lead
        ? [lead, ...chosen.filter((profile) => profile.id !== lead.id)]
        : chosen;
    const members = ordered.map((profile) => ({
      assistantId: profile.id,
      expectedRevision: profile.revision,
    }));
    const body = JSON.stringify({ title: title.trim(), mode, members });
    if (admission.current?.body !== body)
      admission.current = { body, key: `team-create:${crypto.randomUUID()}` };
    submitting.current = true;
    setBusy(true);
    setError(undefined);
    try {
      const result = await dispatchRef.current({
        type: "create-team-conversation",
        input: { title: title.trim(), mode, members, idempotencyKey: admission.current.key },
      });
      if (!live.current) return;
      if (result?.ok) retire(() => onCreated(mode));
      else setError("createFailed");
    } catch {
      if (live.current) setError("createFailed");
    } finally {
      submitting.current = false;
      if (live.current) setBusy(false);
    }
  }
  return (
    <Dialog.Root
      open={dialogOpen}
      onOpenChangeComplete={open => { if (!open) afterClose.current?.(); }}
      onOpenChange={(open) => {
        if (!open) close();
      }}
    >
      <Dialog.Portal container={parentPortal}>
        <Dialog.Backdrop className={primitive.overlay} />
        <Dialog.Popup
          ref={setContainer}
          className={`${primitive.dialog} ${groupStyles["team-create-dialog"]}`}
          data-ui-team-create-dialog
          inert={!dialogOpen}
          data-ui-team-create-view={inline ? "assistant" : "group"}
          aria-describedby={inline ? undefined : "group-history-note"}
          initialFocus={name}
          onKeyDown={(event) => {
            if (event.key !== "Escape" || event.defaultPrevented) return;
            event.preventDefault();
            event.stopPropagation();
            close();
          }}
        >
          <PortalContainerProvider value={container}>
            <div className={primitive.dialogHeader} data-ui-team-create-header>
            <Dialog.Title className={inline ? shared["sr-only"] : primitive.dialogTitle}>
              {inline ? t("newAssistant") : controls("newGroup")}
            </Dialog.Title>
            <button
              type="button"
              className={primitive.dialogClose}
              aria-label={t("cancel")}
              disabled={busy}
              onClick={close}
            >
              <X size={18} />
            </button>
            </div>
            {inline ? (
              <AssistantsSection
                snapshot={snapshot}
                dispatch={dispatch}
                navigationGuard={guard}
                initialCreate
                returnLabel={t("backToGroup")}
                onDone={(profile) => {
                  if (profile) {
                    setProfiles((current) => [
                      ...current.filter((item) => item.id !== profile.id),
                      profile,
                    ]);
                    setSelected((current) =>
                      current.length < 8 ? [...current, profile.id] : current,
                    );
                  }
                  setInline(false);
                  requestAnimationFrame(() => newButton.current?.focus());
                }}
              />
            ) : (
              <form
                onSubmit={(event) => {
                  event.preventDefault();
                  void submit();
                }}
              >
                <div className={primitive.dialogBody} data-ui-team-create-body>
                <label className={styles.field}>
                  <span>{t("groupName")}</span>
                  <input
                    data-ui-field
                    ref={name}
                    value={title}
                    maxLength={200}
                    required
                    aria-invalid={nameTouched && !title.trim() ? true : undefined}
                    aria-describedby={nameTouched && !title.trim() ? "group-name-error" : undefined}
                    onBlur={() => setNameTouched(true)}
                    disabled={busy}
                    onChange={(event) => setTitle(event.target.value)}
                  />
                  {nameTouched && !title.trim() ? (
                    <small id="group-name-error" className={groupStyles["team-field-error"]}>
                      {t("groupNameRequired")}
                    </small>
                  ) : null}
                </label>
                <fieldset className={groupStyles["team-create-mode"]} data-ui-team-mode>
                  <legend>{controls("groupMode")}</legend>
                  <Segmented block label={controls("groupMode")} value={mode} disabled={busy} onChange={setMode}
                    options={(["coordinated", "discussion"] as const).map(value => ({ value, label: controls(value),
                      disabled: !(value === "discussion" ? snapshot.team.availability?.capabilities.canCreateDiscussion : snapshot.team.availability?.capabilities.canCreateCoordinated) }))}/>
                  <p>
                    {controls(
                      mode === "discussion" ? "discussionExplanation" : "coordinatedExplanation",
                    )}
                  </p>
                </fieldset>

                <div className={groupStyles["team-member-heading"]}>
                  <div>
                    <h3>
                      {t("chooseMembers")}{" "}
                      <small data-ui-member-count>
                        {t("selectedMembers", { count: selected.length })}
                      </small>
                    </h3>
                    <button
                      ref={newButton}
                      data-ui-action="new-group-assistant"
                      type="button"
                      className={primitive.button}
                      data-variant="quiet"
                      disabled={busy || loading}
                      onClick={() => setInline(true)}
                    >
                      <Plus size={15} />
                      {t("newAssistant")}
                    </button>
                  </div>
                  <Dialog.Description id="group-history-note">
                    {t("publicHistory")}
                  </Dialog.Description>
                  {choices.length > 6 ? (
                    <label className={styles.field}>
                      <input
                        data-ui-field
                        className={groupStyles["team-member-search"]}
                        type="search"
                        aria-label={t("search")}
                        placeholder={t("search")}
                        value={query}
                        onChange={(event) => setQuery(event.target.value)}
                      />
                    </label>
                  ) : null}
                </div>
                {loading ? (
                  <p className={styles.hint} role="status">
                    {t("loading")}
                  </p>
                ) : choices.length > 0 ? (
                  <div className={groupStyles["team-member-picker"]} data-ui-team-member-picker>
                    {filtered.map((profile) => (
                      <label key={profile.id} className={groupStyles["team-member-choice"]}>
                        <AssistantAvatar
                          identity={profile.id}
                          avatarId={profile.avatarId}
                          size={32}
                        />
                        <span className={styles.copy}>
                          <strong>{profile.name}</strong>
                          {profile.description ? <small>{profile.description}</small> : null}
                        </span>
                        <input
                          type="checkbox"
                          checked={selected.includes(profile.id)}
                          disabled={
                            busy || (!selected.includes(profile.id) && selected.length >= 8)
                          }
                          onChange={(event) =>
                            setSelected((current) =>
                              event.target.checked
                                ? [...current, profile.id]
                                : current.filter((id) => id !== profile.id),
                            )
                          }
                        />
                      </label>
                    ))}
                  </div>
                ) : null}
                {!loading && choices.length > 0 && filtered.length === 0 ? (
                  <p className={styles.hint}>{t("noMatches")}</p>
                ) : null}
                {!loading && !choices.length ? (
                  <p className={styles.hint}>{t("noAssistants")}</p>
                ) : null}
                {mode === "coordinated" ? (
                  <div className={styles.field}>
                    <span>{controls("coordinator")}</span>
                    <Select
                      label={controls("coordinator")}
                      value={lead?.id ?? "none"}
                      disabled={busy || chosen.length === 0}
                      onValueChange={setCoordinator}
                      options={
                        chosen.length
                          ? chosen.map((profile) => ({
                              value: profile.id,
                              label: profile.name,
                              icon: (
                                <AssistantAvatar
                                  identity={profile.id}
                                  avatarId={profile.avatarId}
                                  size={24}
                                />
                              ),
                            }))
                          : [
                              {
                                value: "none",
                                label: controls("coordinatorRequired"),
                                disabled: true,
                              },
                            ]
                      }
                    />
                  </div>
                ) : null}
                </div>
                {error ? (
                  <div className={primitive.dialogError} role="alert">
                    <p>{t(error)}</p>
                    <button className={primitive.button} type="button" disabled={busy} onClick={() => void load()}>{t("retry")}</button>
                  </div>
                ) : null}
                <div className={`${primitive.dialogActions} ${groupStyles["team-create-footer"]}`} data-ui-form-actions>
                  <span role="status">
                    {selected.length < 2
                      ? t("minimumMembers")
                      : selected.length === 8
                        ? t("memberLimit")
                        : !title.trim()
                          ? t("groupNameRequired")
                          : ""}
                  </span>
                  <button
                    type="button"
                    className={primitive.button}
                    data-variant="quiet"
                    disabled={busy}
                    onClick={close}
                  >
                    {t("cancel")}
                  </button>
                  <button
                    type="submit"
                    className={primitive.button}
                    data-variant="primary"
                    disabled={busy || loading || !valid}
                    aria-busy={busy}
                  >
                    {t("createGroup")}
                  </button>
                </div>
              </form>
            )}
          </PortalContainerProvider>
        </Dialog.Popup>
      </Dialog.Portal>
    </Dialog.Root>
  );
}
