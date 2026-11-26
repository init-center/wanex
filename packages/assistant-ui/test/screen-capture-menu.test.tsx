// @vitest-environment happy-dom

import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vite-plus/test";
import type { Snapshot } from "../src/application/model.js";
import { AppLanguageProvider } from "../src/i18n/provider.js";
import { ScreenCaptureContext, type ScreenCaptureContextValue } from "../src/ui/composer/capture-context.js";
import { ComposerAddMenu } from "../src/ui/composer/controls.js";

let root: Root | undefined;

const minimalSnapshot = {
  kind: "web.snapshot",
  generatedAt: 1,
  conversation: { sessionId: "session-1" },
  view: {
    conversationAttachmentCanUpload: true,
    conversationAttachmentAccept: "image/*",
    conversationAttachmentMessage: "",
    workspaceFolders: { available: false, canPick: false, recent: [] },
    commandPalette: { state: "idle", rows: [] },
  },
} as unknown as Snapshot;

beforeEach(() => vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true));
afterEach(async () => {
  await act(async () => root?.unmount());
  root = undefined;
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  document.body.replaceChildren();
});

async function renderMenu(options: {
  readonly screenCapture?: ScreenCaptureContextValue;
  readonly uploadFiles?: (files: readonly File[]) => Promise<void>;
}) {
  const host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
  const uploadFiles = options.uploadFiles ?? vi.fn(async () => {});
  const menu = (
    <AppLanguageProvider locale="en">
      <ComposerAddMenu
        snapshot={minimalSnapshot}
        busy={false}
        folderBusy={false}
        addFolder={vi.fn()}
        uploadFiles={uploadFiles}
        togglePlan={vi.fn()}
        planning={false}
        modeBusy={false}
        openGoal={vi.fn()}
        openAside={vi.fn()}
        openCommands={vi.fn()}
        dispatch={vi.fn(async () => true)}
      />
    </AppLanguageProvider>
  );
  await act(async () => {
    root!.render(
      options.screenCapture === undefined ? (
        menu
      ) : (
        <ScreenCaptureContext.Provider value={options.screenCapture}>
          {menu}
        </ScreenCaptureContext.Provider>
      ),
    );
  });
  const trigger = document.querySelector<HTMLButtonElement>('[data-ui-action="open-add-menu"]')!;
  await act(async () => {
    trigger.click();
  });
  return { uploadFiles };
}

describe("ComposerAddMenu screen capture integration", () => {
  it("omits the Capture screen menu item when ScreenCaptureContext is absent", async () => {
    await renderMenu({});
    expect(document.querySelector('[data-ui-action="add-attachment"]')).not.toBeNull();
    expect(document.querySelector('[data-ui-action="capture-screen"]')).toBeNull();
  });

  it("invokes ScreenCaptureContext and uploads the captured PNG through uploadFiles", async () => {
    const file = new File([new Uint8Array([137, 80, 78, 71])], "screenshot-20261125-120000.png", {
      type: "image/png",
    });
    const captureScreenRegion = vi.fn(async () => ({
      kind: "captured" as const,
      file,
    }));
    const uploadFiles = vi.fn(async () => {});
    await renderMenu({
      screenCapture: { captureScreenRegion },
      uploadFiles,
    });

    const item = document.querySelector<HTMLElement>('[data-ui-action="capture-screen"]');
    expect(item).not.toBeNull();
    await act(async () => {
      item!.click();
    });
    expect(captureScreenRegion).toHaveBeenCalledTimes(1);
    expect(uploadFiles).toHaveBeenCalledExactlyOnceWith([file]);
  });
});
