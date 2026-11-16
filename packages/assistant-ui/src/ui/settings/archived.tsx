import { useListPresenceMotion } from "../primitives/use-list-presence-motion.js";
import { useLayoutEffect, useMemo, useRef, useState } from "react";
import type { Snapshot } from "../../application/model.js";
import type { Client, NavigationSession, SessionNavigation } from "../../client/contracts.js";
import { useAppTranslation } from "../../i18n/provider.js";
import { Archive, ArchiveRestore } from "../icons/index.js";
import type { DispatchAction } from "../shared/action.js";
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
  const search = useRef<HTMLInputElement>(null);
  const buttons = useRef(new Map<string, HTMLButtonElement>());
  const removedFocus = useRef<number | undefined>(undefined);
  const all: readonly NavigationSession[] = sessionNavigation?.archived ?? snapshot.view.archivedSessions;
  const rows = all.filter(row => row.label.toLocaleLowerCase().includes(query.trim().toLocaleLowerCase()));
  const normalizedQuery = query.trim().toLocaleLowerCase();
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
  return <section data-ui-archived-settings>
    <SettingsHeading title={t("archivedConversations")} description={settingsText("archivedHint")}/>
    <input ref={search} className={styles["archive-search"]} type="search" value={query} onChange={event => setQuery(event.target.value)} aria-label={t("searchConversations")} placeholder={t("searchConversations")}/>
    {list.rows.length ? <ul ref={list.root} className={styles["archive-list"]} data-ui-archived-sessions aria-label={t("archivedConversations")}>
      {list.rows.map(({ record: row, exiting }) => {
        const key = archiveKey(row);
        return <ArchivedRow key={key} row={row} exiting={exiting} ownerScope={row.navigation ? key : client} dispatch={row.navigation?.dispatch ?? dispatch}
          buttonRef={button => { if (button) buttons.current.set(key, button); else buttons.current.delete(key); }}
          onFocusedRemoval={() => { removedFocus.current = list.rows.findIndex(item => item.record === row); }}/>
      })}
    </ul> : <div className={styles["archive-empty"]}>
      <span className={styles["archive-empty-mark"]}><Archive size={20}/></span>
      <p>{t(query.trim() ? "noMatches" : "noArchivedConversations")}</p>
    </div>}
  </section>;
}

function ArchivedRow({ row, exiting, dispatch, buttonRef, onFocusedRemoval, ownerScope }: {
  readonly ownerScope: object | string;
  readonly row: NavigationSession;
  readonly exiting: boolean;
  readonly dispatch: DispatchAction;
  readonly buttonRef: (button: HTMLButtonElement | null) => void;
  readonly onFocusedRemoval: () => void;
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
  const date = new Date(row.updatedAt);
  const hasDate = Number.isFinite(date.getTime());
  return <li className={styles["archive-row"]} data-ui-list-item={archiveKey(row)} data-ui-list-exiting={exiting ? "" : undefined}
    inert={exiting || undefined} aria-hidden={exiting || undefined} data-ui-session={row.sessionId} data-ui-session-archived="true" aria-busy={pending}>
    <div className={styles["archive-copy"]}>
      <span data-ui-session-title title={row.label}>{row.label}</span>
      {row.navigation?.locationLabel ? <small>{row.navigation.locationLabel}</small> : null}
    </div>
    {hasDate ? <time className={styles["archive-date"]} dateTime={date.toISOString()}
      title={settingsText("archiveUpdated", { date: new Intl.DateTimeFormat(i18n.language, { dateStyle: "long", timeStyle: "short" }).format(date) })}>
      {new Intl.DateTimeFormat(i18n.language, { ...(date.getFullYear() === new Date().getFullYear() ? {} : { year: "numeric" as const }), month: "short", day: "numeric" }).format(date)}
    </time> : null}
    <button ref={node => { button.current = node; buttonRef(node); }} type="button" className={styles["archive-restore"]}
      data-ui-archive-restore={exiting ? undefined : row.sessionId} disabled={exiting || pending || row.navigation?.unavailable}
      aria-label={settingsText("restoreConversation", { name: row.label })} onClick={() => void restore()}>
      <ArchiveRestore size={14}/>{t("restore")}
    </button>
    {failed ? <p className={styles["archive-error"]} role="alert">{settingsText("archiveRestoreFailed")}</p> : null}
  </li>;
}

function archiveKey(row: NavigationSession): string {
  return row.navigation ? JSON.stringify([row.navigation.key, row.navigation.generation]) : row.sessionId;
}
