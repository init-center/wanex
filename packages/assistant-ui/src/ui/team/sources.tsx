import { AlertDialog as Dialog } from "@base-ui/react/alert-dialog";
import { FileText, Project, X } from "../icons/index.js";
import { useEffect, useId, useRef, useState, type KeyboardEvent, type ReactNode } from "react";
import { isGroupFolderResult } from "@wanex/assistant/group-folders";
import type { ConversationFolder } from "@wanex/assistant/folders";
import type { Snapshot } from "../../application/model.js";
import type { DispatchActionResult } from "../shared/action.js";
import { useAppTranslation } from "../../i18n/provider.js";
import { MemoryPanel } from "../settings/memory.js";
import type { SettingsNavigationGuard } from "../settings/assistants.js";
import buttons from "../primitives/styles.module.css";
import { PortalContainerProvider, usePortalContainer } from "../primitives/portal.js";
import styles from "./styles.module.css";
import editorStyles from "../primitives/editor-dialog.module.css";
import segmentedStyles from "../primitives/segmented.module.css";
import { useSegmentedThumb } from "../primitives/segmented.js";

type SourceTab = "sources" | "group" | "project";
type Props = {
  readonly open: boolean;
  readonly snapshot: Snapshot;
  readonly conversationId: string;
  readonly dispatch: DispatchActionResult;
  readonly onClose: () => void;
};

export function TeamSourcesDialog(props: Props): ReactNode {
  const [retained, setRetained] = useState(false);
  if (props.open && !retained) setRetained(true);
  // Retain only the exit display. Closing immediately fences the read lifecycle;
  // a different group always gets a different draft and request owner.
  return props.open || retained ? <SourcesContent key={props.conversationId} {...props} onExited={() => setRetained(false)} /> : null;
}

function SourcesContent({ open, snapshot, conversationId, dispatch, onClose, onExited }: Props & { readonly onExited: () => void }): ReactNode {
  const { t } = useAppTranslation("memories");
  const { t: controlsText } = useAppTranslation("controls");
  const portal = usePortalContainer();
  const id = useId();
  const [container, setContainer] = useState<HTMLDivElement | null>(null);
  const [tab, setTab] = useState<SourceTab>("sources");
  const segmented = useSegmentedThumb(tab);
  const [focusedTab, setFocusedTab] = useState<SourceTab>("sources");
  const [project, setProject] = useState<ConversationFolder>();
  const [projectState, setProjectState] = useState<"loading" | "ready" | "error">("loading");
  const [refresh, setRefresh] = useState(0);
  const [busy, setBusy] = useState(false);
  const guard = useRef<SettingsNavigationGuard["current"]>(undefined);
  const closeButton = useRef<HTMLButtonElement>(null);
  const returnFocus = useRef<HTMLElement | null>(null);
  const tabButtons = useRef<Partial<Record<SourceTab, HTMLButtonElement | null>>>({});
  const dispatchRef = useRef(dispatch);
  dispatchRef.current = dispatch;

  useEffect(() => {
    if (!open) return;
    let current = true;
    setProject(undefined);
    setProjectState("loading");
    void (async () => {
      try {
        const result = await dispatchRef.current({
          type: "read-group-folders",
          input: { conversationId },
        });
        if (!current) return;
        if (
          !result?.ok ||
          result.output?.kind !== "web.group-folders" ||
          !isGroupFolderResult(result.output.result) ||
          result.output.result.kind !== "assistant.group-folders"
        ) {
          setProjectState("error");
          return;
        }
        setProject(result.output.result.link.folder ?? undefined);
        setProjectState("ready");
      } catch {
        if (current) setProjectState("error");
      }
    })();
    return () => {
      current = false;
    };
  }, [open, conversationId, refresh]);

  function navigate(next: () => void): void {
    if (busy) return;
    if (guard.current) guard.current(next);
    else next();
  }
  function select(next: SourceTab): void {
    if (next === tab) return;
    navigate(() => {
      setTab(next);
      setFocusedTab(next);
    });
  }
  function moveFocus(event: KeyboardEvent<HTMLElement>): void {
    if (!["ArrowLeft", "ArrowRight", "Home", "End"].includes(event.key)) return;
    event.preventDefault();
    event.stopPropagation();
    const available: SourceTab[] = project ? ["sources", "group", "project"] : ["sources", "group"];
    const current = available.indexOf(focusedTab);
    const index =
      event.key === "Home"
        ? 0
        : event.key === "End"
          ? available.length - 1
          : (current + (event.key === "ArrowRight" ? 1 : -1) + available.length) % available.length;
    const next = available[index]!;
    setFocusedTab(next);
    tabButtons.current[next]?.focus();
  }
  const close = () => navigate(onClose);
  return (
    <Dialog.Root
      open={open}
      onOpenChangeComplete={value => { if (!value) onExited(); }}
      onOpenChange={(next) => {
        if (!next) close();
      }}
    >
      <Dialog.Portal container={portal}>
        <Dialog.Backdrop className={editorStyles.backdrop} />
        <Dialog.Popup
          ref={setContainer}
          inert={!open}
          data-ui-team-sources
          className={editorStyles.dialog}
          aria-describedby={undefined}
          initialFocus={() => {
            returnFocus.current = document.activeElement instanceof HTMLElement ? document.activeElement : null;
            return closeButton.current;
          }}
          finalFocus={() => {
            const target = returnFocus.current;
            if (document.activeElement !== document.body && !container?.contains(document.activeElement)) return false;
            return target?.isConnected && !target.matches(":disabled") && !target.closest("[inert], [hidden]") ? target : false;
          }}
          onKeyDown={(event) => {
            if (event.key === "Tab") event.stopPropagation();
          }}
          onKeyDownCapture={(event) => {
            if (event.key !== "Escape") return;
            event.preventDefault();
            event.stopPropagation();
            close();
          }}
        >
          <PortalContainerProvider value={container}>
            <header className={editorStyles.header}>
            <Dialog.Title>{t("groupSources")}</Dialog.Title>
            <button
              ref={closeButton}
              type="button"
              aria-label={t("close")}
              disabled={busy}
              onClick={close}
            >
              <X size={16} />
            </button>
            </header>
            <div className={editorStyles.body}>
            <div
              ref={segmented}
              className={`${segmentedStyles.root} ${styles["team-sources-tabs"]}`}
              data-block
              role="tablist"
              aria-label={t("groupSources")}
              data-ui-team-source-tab={tab}
              onKeyDown={moveFocus}
            >
              <span className={segmentedStyles.thumb} aria-hidden="true"/>
              {(["sources", "group", "project"] as const).map((value) => (
                <button
                  key={value}
                  ref={(element) => {
                    tabButtons.current[value] = element;
                  }}
                  type="button"
                  role="tab"
                  id={`${id}-tab-${value}`}
                  aria-controls={`${id}-panel-${value}`}
                  aria-selected={tab === value}
                  tabIndex={focusedTab === value ? 0 : -1}
                  disabled={busy || (value === "project" && !project)}
                  title={
                    value === "project" && !project
                      ? t(projectState === "loading" ? "loadingProject" : "projectNotLinked")
                      : undefined
                  }
                  onFocus={() => setFocusedTab(value)}
                  onClick={() => select(value)}
                >
                  {t(
                    value === "sources"
                      ? "sourcesTab"
                      : value === "group"
                        ? "conclusionsTab"
                        : "projectTab",
                  )}
                </button>
              ))}
            </div>
            {(["sources", "group", "project"] as const).map((value) => (
              <section
                key={value}
                role="tabpanel"
                id={`${id}-panel-${value}`}
                aria-labelledby={`${id}-tab-${value}`}
                tabIndex={0}
                hidden={tab !== value}
              >
                {value === "sources" ? (
                  <div className={styles["team-source-list"]}>
                    <p className={styles["team-source-note"]}>{t("sourcesReadOnly")}</p>
                    {snapshot.team.page?.messages.length ? (
                      snapshot.team.page.messages.map((message) => {
                        const text = message.content
                          .filter((part) => part.type === "text")
                          .map((part) => part.text)
                          .join("\n");
                        const resources = message.content.filter(
                          (part) => part.type === "resource",
                        ).length;
                        const participant = snapshot.team.page?.participants.find(
                          (candidate) => candidate.participantId === message.authorParticipantId,
                        );
                        const author =
                          message.authorSnapshot?.name ??
                          participant?.displayName ??
                          controlsText(`participantKind.${participant?.kind ?? "system"}`);
                        return (
                          <article key={message.messageId} className={styles["team-source-row"]}>
                            <FileText size={16} aria-hidden="true" />
                            <div>
                              <strong>{author}</strong>
                              <p>{text || t("sharedResource")}</p>
                              {resources ? (
                                <small>{t("resourceCount", { count: resources })}</small>
                              ) : null}
                            </div>
                          </article>
                        );
                      })
                    ) : (
                      <p className={styles["team-source-empty"]}>{t("noSharedSources")}</p>
                    )}
                    {project ? (
                      <p className={styles["team-project-source"]}>
                        <Project size={14} aria-hidden="true" />
                        <span>{project.displayPath}</span>
                      </p>
                    ) : null}
                    {projectState === "error" ? (
                      <p role="status" className={styles["team-source-note"]}>
                        {t("projectLoadFailed")}{" "}
                        <button
                          type="button"
                          className={buttons.button}
                          data-variant="quiet"
                          data-size="compact"
                          onClick={() => setRefresh((value) => value + 1)}
                        >
                          {t("retry")}
                        </button>
                      </p>
                    ) : null}
                  </div>
                ) : tab === value ? (
                  <MemoryPanel
                    key={value}
                    scope={
                      value === "group"
                        ? { kind: "group", id: conversationId }
                        : { kind: "folder", id: project!.id }
                    }
                    dispatch={dispatch}
                    navigationGuard={guard}
                    onBusyChange={setBusy}
                  />
                ) : null}
              </section>
            ))}
            </div>
          </PortalContainerProvider>
        </Dialog.Popup>
      </Dialog.Portal>
    </Dialog.Root>
  );
}
