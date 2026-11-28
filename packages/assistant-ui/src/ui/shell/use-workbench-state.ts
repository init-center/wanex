import { useCallback, useLayoutEffect, useMemo, useRef, useState } from "react";
import type { Snapshot } from "../../application/model.js";
import type { AppProps } from "../../client/contracts.js";
import { useResultsSelection } from "../resources/reader.js";
import { conversationResults } from "../resources/results.js";
import type { PanelPage } from "../workbench/panel.js";
import type { WorkbenchFileTarget } from "../workbench/open-file-context.js";

/**
 * Single discriminated state for the Workbench panel.
 * Replaces 5 parallel booleans/nullable flags (`showWorkbench`, `toolPage`,
 * `actionPanel`, `showContext`, `resultReader.open`) so mutually exclusive tabs
 * can never shadow each other or leave an empty open workbench.
 */
export type WorkbenchState =
  | { readonly open: false; readonly lastPage?: PanelPage | undefined }
  | {
      readonly open: true;
      readonly page?: PanelPage | undefined;
      readonly lastPage?: PanelPage | undefined;
    };

export function useWorkbenchState({
  snapshot,
  workspaceTools,
}: {
  readonly snapshot: Snapshot | undefined;
  readonly workspaceTools: AppProps["workspaceTools"];
}) {
  const selectionKind = snapshot?.view.selection?.kind;
  const isTeam = selectionKind === "team";
  const resultScope =
    snapshot?.view.selection?.kind === "team"
      ? `team:${snapshot.view.selection.conversationId}`
      : (snapshot?.conversation.sessionId ?? "new");

  const resultReader = useResultsSelection(resultScope);
  const results = conversationResults(snapshot);
  // An explicitly opened historical card carries already admitted evidence.
  // Keep it within this selection scope; native read/mutation checks still apply.
  if (resultReader.entry && !results.some((entry) => entry.key === resultReader.entry!.key)) {
    results.unshift(resultReader.entry);
  }

  const [state, setState] = useState<WorkbenchState>({ open: false });
  const [fileRequest, setFileRequest] = useState<WorkbenchFileTarget>();
  const fileNonceRef = useRef(0);
  const openerRef = useRef<HTMLElement | null>(null);

  const isTeamRef = useRef(isTeam);
  isTeamRef.current = isTeam;

  // Switching 1-on-1 session closes the session-scoped Goal panel cleanly.
  useLayoutEffect(() => {
    setState((current) =>
      current.open && current.page === "goal"
        ? { open: false, lastPage: current.lastPage }
        : current,
    );
  }, [snapshot?.conversation.sessionId]);

  // Switching conversation/group scope closes the scope-bound Results reader cleanly.
  useLayoutEffect(() => {
    setState((current) =>
      current.open && current.page === "results"
        ? { open: false, lastPage: current.lastPage }
        : current,
    );
  }, [resultScope]);

  // If resultReader is opened directly via `resultReader.show`, keep state consistent.
  const open = (state.open && (state.page !== "results" || resultReader.open)) || resultReader.open;
  const selectedPanel: PanelPage | undefined = open
    ? (state.open ? state.page : "results")
    : undefined;

  const closeWorkbench = useCallback(() => {
    openerRef.current = null;
    resultReader.close();
    setState((current) =>
      current.open
        ? { open: false, lastPage: current.lastPage }
        : current,
    );
  }, [resultReader.close]);

  const closeGoalPanel = useCallback(() => {
    setState((current) =>
      current.open && current.page === "goal"
        ? { open: false, lastPage: current.lastPage }
        : current,
    );
  }, []);

  const selectPanel = useCallback(
    (requested: PanelPage) => {
      const group = isTeamRef.current;
      const page: PanelPage =
        (requested === "members" && !group) || (requested === "goal" && group)
          ? group
            ? "members"
            : "results"
          : requested;
      if (page === "results") {
        resultReader.show(undefined);
      } else {
        resultReader.close();
      }
      setState({ open: true, page, lastPage: page });
    },
    [resultReader.close, resultReader.show],
  );

  const toggleWorkbench = useCallback(() => {
    if (open) {
      closeWorkbench();
      return;
    }
    const fallback: PanelPage = isTeamRef.current ? "members" : "results";
    selectPanel(state.lastPage ?? fallback);
  }, [open, closeWorkbench, selectPanel, state.lastPage]);

  const openResultReader = useCallback(
    (key: string | undefined, entry?: Parameters<typeof resultReader.show>[1]) => {
      resultReader.show(key, entry);
      setState({ open: true, page: "results", lastPage: "results" });
    },
    [resultReader.show],
  );

  const openWorkbenchFile = useMemo(
    () =>
      workspaceTools === undefined
        ? undefined
        : (request: { readonly relativePath: string; readonly folderName?: string }) => {
            fileNonceRef.current += 1;
            resultReader.close();
            setState((current) => {
              const retainedToolPage =
                current.open && current.page?.startsWith("tool_") ? current.page : undefined;
              return {
                open: true,
                ...(retainedToolPage === undefined ? {} : { page: retainedToolPage }),
                ...(current.lastPage === undefined ? {} : { lastPage: current.lastPage }),
              };
            });
            setFileRequest({
              ...request,
              nonce: fileNonceRef.current,
            });
          },
    [workspaceTools, resultReader.close],
  );

  return {
    open,
    selectedPanel,
    isGoalOpen: selectedPanel === "goal",
    isResultsOpen: selectedPanel === "results",
    isMembersOpen: selectedPanel === "members",
    results,
    resultReader,
    fileRequest,
    openerRef,
    selectPanel,
    closeWorkbench,
    closeGoalPanel,
    toggleWorkbench,
    openResultReader,
    openWorkbenchFile,
  };
}
