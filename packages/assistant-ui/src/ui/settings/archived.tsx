import { useListPresenceMotion } from "../primitives/use-list-presence-motion.js";
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import type { Snapshot } from "../../application/model.js";
import type { Client, NavigationSearchHit, NavigationSession, SessionNavigation } from "../../client/contracts.js";
import { useAppTranslation } from "../../i18n/provider.js";
import { Archive, ArchiveRestore, Eye, Trash2 } from "../icons/index.js";
import { HighlightedText, parseSearchTerms } from "../commands/search-filters.js";
import type { DispatchAction } from "../shared/action.js";
import { ArchivedConversationPreviewDialog } from "./archived-preview.js";
import { SettingsConfirmation } from "./confirmation.js";
import shared from "../shared/styles.module.css";
import { SettingsHeading } from "./heading.js";
import styles from "./styles.module.css";

export function ArchivedSection({ snapshot, sessionNavigation, dispatch, client }: {
  readonly client: Client;
  readonly snapshot: Snapshot;
  readonly sessionNavigation?: SessionNavigation;
  readonly dispatch: DispatchAction;
}) {
  const { t } = useAppTranslation("controls");
  const { t: settingsText } = useAppTranslation("settings");
  const [query, setQuery] = useState("");
  const [ftsHits, setFtsHits] = useState<readonly NavigationSearchHit[]>([]);
  const search = useRef<HTMLInputElement>(null);
  const buttons = useRef(new Map<string, HTMLButtonElement>());
  const removedFocus = useRef<number | undefined>(undefined);
  const navigationSearchRef = useRef(sessionNavigation?.searchConversations);
  navigationSearchRef.current = sessionNavigation?.searchConversations;
  const hasNavigationSearch = sessionNavigation?.searchConversations !== undefined;
  const canFullTextSearch = hasNavigationSearch || client.searchConversations !== undefined;
  const [deletion, setDeletion] = useState<{
    readonly row: NavigationSession;
    readonly dispatch: DispatchAction;
  }>();
  const [preview, setPreview] = useState<{
    readonly row: NavigationSession;
    readonly dispatch: DispatchAction;
    readonly sequence?: number;
    readonly query?: string;
  }>();
  const [deleting, setDeleting] = useState(false);
  const [deleteFailed, setDeleteFailed] = useState(false);
  const deleteOwner = useRef({ active: false, busy: false });
  const returnFocus = useRef<HTMLElement | null>(null);
  useLayoutEffect(() => {
    const owner = { active: true, busy: false };
    deleteOwner.current = owner;
    setDeletion(undefined); setPreview(undefined); setDeleting(false); setDeleteFailed(false);
    setFtsHits([]);
    return () => { owner.active = false; };
  }, [client]);

  useEffect(() => {
    const trimmed = query.trim();
    if (!trimmed || !canFullTextSearch) {
      setFtsHits([]);
      return;
    }
    const controller = new AbortController();
    const request = { query: trimmed, includeArchived: true, archivedOnly: true, limit: 50 };
    const timer = setTimeout(() => {
      const navSearch = navigationSearchRef.current;
      const promise = navSearch
        ? navSearch(request, { signal: controller.signal })
        : client.searchConversations!(request, { signal: controller.signal }).then((result) => result.hits);
      void promise.then(
        (hits) => {
          if (controller.signal.aborted) return;
          setFtsHits(hits.filter((hit) => hit.status === "archived"));
        },
        () => {
          if (controller.signal.aborted) return;
          setFtsHits([]);
        },
      );
    }, 150);
    return () => {
      clearTimeout(timer);
      controller.abort();
    };
  }, [canFullTextSearch, client, hasNavigationSearch, query]);

  const all: readonly NavigationSession[] = sessionNavigation?.archived ?? snapshot.view.archivedSessions;
  const trimmedQuery = query.trim();
  const normalizedQuery = trimmedQuery.toLocaleLowerCase();
  const highlightTerms = useMemo(() => parseSearchTerms(trimmedQuery), [trimmedQuery]);
  const hitsByKey = useMemo(() => {
    const map = new Map<string, NavigationSearchHit>();
    for (const hit of ftsHits) {
      map.set(hit.navigation?.key ?? hit.sessionId, hit);
    }
    return map;
  }, [ftsHits]);

  const rows = useMemo(() => {
    if (!normalizedQuery) return all;
    const titleMatches = all.filter(row => row.label.toLocaleLowerCase().includes(normalizedQuery));
    if (ftsHits.length === 0) return titleMatches;
    const seen = new Set(titleMatches.map(row => row.navigation?.key ?? row.sessionId));
    const extra: NavigationSession[] = [];
    for (const hit of ftsHits) {
      const lookupKey = hit.navigation?.key ?? hit.sessionId;
      if (seen.has(lookupKey)) continue;
      const known = all.find(row => (row.navigation?.key ?? row.sessionId) === lookupKey || row.sessionId === hit.sessionId);
      if (known) {
        seen.add(known.navigation?.key ?? known.sessionId);
        extra.push(known);
      } else {
        seen.add(lookupKey);
        extra.push({
          sessionId: hit.sessionId,
          label: hit.title.trim() || t("newConversation"),
          kind: "agent",
          status: "archived",
          revision: hit.revision,
          createdAt: hit.updatedAt,
          updatedAt: hit.updatedAt,
          selected: false,
          archived: true,
          ...(hit.navigation === undefined ? {} : { navigation: hit.navigation }),
        });
      }
    }
    return [...titleMatches, ...extra];
  }, [all, ftsHits, normalizedQuery, t]);

  const motionScope = useMemo(() => ({ client, query: normalizedQuery }), [client, normalizedQuery]);
  const list = useListPresenceMotion<NavigationSession, HTMLUListElement>(rows, motionScope, archiveKey);
  useLayoutEffect(() => {
    const index = removedFocus.current;
    removedFocus.current = undefined;
    const focused = document.activeElement;
    if (index === undefined || (focused !== document.body && !(focused instanceof HTMLElement && focused.closest("[inert]")))) return;
    const next = rows[Math.min(index, rows.length - 1)];
    const target = next === undefined ? undefined : buttons.current.get(archiveKey(next));
    (target && !target.disabled ? target : search.current)?.focus();
  });
  const currentTarget = deletion && all.find(row => archiveKey(row) === archiveKey(deletion.row));
  const deleteChanged = currentTarget !== undefined && currentTarget.revision !== deletion?.row.revision;
  const deleteUnavailable = currentTarget?.navigation?.unavailable === true;
  async function deleteConversation(): Promise<void> {
    const owner = deleteOwner.current;
    if (!deletion || !owner.active || owner.busy || deleteChanged || deleteUnavailable) return;
    owner.busy = true;
    setDeleting(true); setDeleteFailed(false);
    try {
      const { sessionId, revision } = deletion.row;
      if (await deletion.dispatch({ type: "delete-archived-session", input: { sessionId, expectedRevision: revision } })) {
        if (owner.active) {
          returnFocus.current = null;
          setDeletion(undefined);
        }
      } else if (owner.active) setDeleteFailed(true);
    } catch {
      if (owner.active) setDeleteFailed(true);
    } finally {
      owner.busy = false;
      if (owner.active) setDeleting(false);
    }
  }
  return <section data-ui-archived-settings>
    <SettingsHeading title={t("archivedConversations")} description={settingsText("archivedHint")}/>
    <input ref={search} className={styles["archive-search"]} type="search" value={query} onChange={event => setQuery(event.target.value)} aria-label={t("searchConversations")} placeholder={t("searchConversations")}/>
    {list.rows.length ? <ul ref={list.root} className={styles["archive-list"]} data-ui-archived-sessions aria-label={t("archivedConversations")}>
      {list.rows.map(({ record: row, exiting }) => {
        const key = archiveKey(row);
        const hit = hitsByKey.get(row.navigation?.key ?? row.sessionId) ?? hitsByKey.get(row.sessionId);
        return <ArchivedRow key={key} row={row} exiting={exiting} ownerScope={row.navigation ? key : client} dispatch={row.navigation?.dispatch ?? dispatch}
          {...(hit?.snippet === undefined ? {} : { snippet: hit.snippet })}
          highlightTerms={highlightTerms}
          canPreview={row.navigation ? row.navigation.readConversation !== undefined : client.readConversation !== undefined}
          onPreview={() => setPreview({
            row,
            dispatch: row.navigation?.dispatch ?? dispatch,
            ...(hit?.messageSequence === undefined ? {} : { sequence: hit.messageSequence }),
            ...(trimmedQuery.length === 0 ? {} : { query: trimmedQuery }),
          })}
          onDelete={trigger => {
            if (deleteOwner.current.busy) return;
            returnFocus.current = trigger;
            setDeleteFailed(false);
            setDeletion({ row, dispatch: row.navigation?.dispatch ?? dispatch });
          }}
          buttonRef={button => { if (button) buttons.current.set(key, button); else buttons.current.delete(key); }}
          onFocusedRemoval={() => { removedFocus.current = list.rows.findIndex(item => item.record === row); }}/>
      })}
    </ul> : <div className={styles["archive-empty"]}>
      <span className={styles["archive-empty-mark"]}><Archive size={20}/></span>
      <p>{t(query.trim() ? "noMatches" : "noArchivedConversations")}</p>
    </div>}
    {deletion && (currentTarget || deleting || deleteFailed) ? <SettingsConfirmation
      title={settingsText("deleteArchivedTitle", { name: deletion.row.label })}
      description={settingsText("deleteArchivedDescription")}
      cancelLabel={t("cancel")}
      confirmLabel={settingsText("deleteArchived")}
      busy={deleting}
      isBusy={() => deleteOwner.current.busy}
      confirmDisabled={deleteUnavailable || deleteChanged}
      returnFocus={returnFocus}
      fallbackFocus={search}
      error={deleteChanged ? settingsText("deleteArchivedChanged") : deleteFailed ? settingsText("deleteArchivedFailed") : undefined}
      qa="archived-conversation"
      onCancel={() => {
        if (!currentTarget) returnFocus.current = null;
        setDeletion(undefined);
      }}
      onConfirm={() => void deleteConversation()}
    /> : null}
    {preview ? <ArchivedConversationPreviewDialog
      session={preview.row}
      client={client}
      dispatch={preview.dispatch}
      {...(preview.sequence === undefined ? {} : { highlightSequence: preview.sequence })}
      {...(preview.query === undefined ? {} : { highlightQuery: preview.query })}
      onClose={() => setPreview(undefined)}
    /> : null}
  </section>;
}

function ArchivedRow({ row, exiting, dispatch, buttonRef, onFocusedRemoval, ownerScope, canPreview, onPreview, onDelete, snippet, highlightTerms }: {
  readonly canPreview: boolean;
  readonly onPreview: () => void;
  readonly onDelete: (trigger: HTMLButtonElement) => void;
  readonly ownerScope: object | string;
  readonly row: NavigationSession;
  readonly exiting: boolean;
  readonly dispatch: DispatchAction;
  readonly buttonRef: (button: HTMLButtonElement | null) => void;
  readonly onFocusedRemoval: () => void;
  readonly snippet?: string;
  readonly highlightTerms: readonly string[];
}) {
  const { t } = useAppTranslation("controls");
  const { t: settingsText, i18n } = useAppTranslation("settings");
  const [pending, setPending] = useState(false);
  const [failed, setFailed] = useState(false);
  const button = useRef<HTMLButtonElement>(null);
  const removal = useRef(onFocusedRemoval);
  removal.current = onFocusedRemoval;
  const owner = useRef({ active: false, pending: false });
  useLayoutEffect(() => {
    const current = { active: !exiting, pending: false };
    owner.current = current;
    setPending(false); setFailed(false);
    return () => { current.active = false; };
  }, [ownerScope, exiting]);
  useLayoutEffect(() => {
    if (exiting && document.activeElement === button.current) removal.current();
  }, [exiting]);
  useLayoutEffect(() => () => {
    if (document.activeElement === button.current) removal.current();
  }, []);
  async function restore(): Promise<void> {
    const current = owner.current;
    if (!current.active || current.pending || row.navigation?.unavailable) return;
    current.pending = true;
    setPending(true); setFailed(false);
    try {
      const accepted = await dispatch({ type: "restore-session", input: { sessionId: row.sessionId, expectedRevision: row.revision } });
      if (current.active) setFailed(!accepted);
    } catch {
      if (current.active) setFailed(true);
    } finally {
      current.pending = false;
      if (current.active) setPending(false);
    }
  }
  const canDelete = row.kind === "agent";
  const unavailable = exiting || row.navigation?.unavailable;
  const date = new Date(row.updatedAt);
  const hasDate = Number.isFinite(date.getTime());
  return <li className={styles["archive-row"]} data-ui-list-item={archiveKey(row)} data-ui-list-exiting={exiting ? "" : undefined}
    inert={exiting || undefined} aria-hidden={exiting || undefined} data-ui-session={row.sessionId} data-ui-session-archived="true" aria-busy={pending}>
    <div className={styles["archive-copy"]}>
      <span data-ui-session-title title={row.label}>
        {highlightTerms.length > 0 ? <HighlightedText text={row.label} terms={highlightTerms} markClassName={styles["archive-mark"]} /> : row.label}
      </span>
      {snippet ? (
        <small className={styles["archive-snippet"]} data-ui-archive-snippet>
          <HighlightedText text={snippet} terms={highlightTerms} markClassName={styles["archive-mark"]} />
        </small>
      ) : null}
      {row.navigation?.locationLabel ? <small>{row.navigation.locationLabel}</small> : null}
    </div>
    {hasDate ? <time className={styles["archive-date"]} dateTime={date.toISOString()}
      title={settingsText("archiveUpdated", { date: new Intl.DateTimeFormat(i18n.language, { dateStyle: "long", timeStyle: "short" }).format(date) })}>
      {new Intl.DateTimeFormat(i18n.language, { ...(date.getFullYear() === new Date().getFullYear() ? {} : { year: "numeric" as const }), month: "short", day: "numeric" }).format(date)}
    </time> : null}
    <div className={styles["archive-actions"]}>
      {canPreview ? <button type="button"
        className={shared["icon-button"]}
        data-ui-archive-preview={exiting ? undefined : row.sessionId} disabled={unavailable || pending}
        aria-label={settingsText("previewConversation", { name: row.label })} title={settingsText("previewArchived")}
        onClick={onPreview}><Eye size={16}/></button> : null}
      <button ref={node => { button.current = node; buttonRef(node); }} type="button" className={styles["archive-restore"]}
        data-ui-archive-restore={exiting ? undefined : row.sessionId} disabled={exiting || pending || row.navigation?.unavailable}
        aria-label={settingsText("restoreConversation", { name: row.label })} onClick={() => void restore()}>
        <ArchiveRestore size={14}/>{t("restore")}
      </button>
      {canDelete ? <button type="button"
        className={`${shared["icon-button"]} ${styles["archive-delete"]}`}
        data-ui-archive-delete={exiting ? undefined : row.sessionId} disabled={unavailable || pending}
        aria-label={settingsText("deleteArchivedConversation", { name: row.label })} title={settingsText("deleteArchived")}
        onClick={event => onDelete(event.currentTarget)}><Trash2 size={16}/></button> : null}
    </div>
    {failed ? <p className={styles["archive-error"]} role="alert">{settingsText("archiveRestoreFailed")}</p> : null}
  </li>;
}

function archiveKey(row: NavigationSession): string {
  return row.navigation ? JSON.stringify([row.navigation.key, row.navigation.generation]) : row.sessionId;
}
