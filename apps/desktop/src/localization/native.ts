import type { MenuItemConstructorOptions, OpenDialogOptions } from "electron";
import { createLocalization, resolveLocale, type AppLocale, type LanguagePreference } from "@wanex/assistant-ui/localization";
import { desktopResources } from "./resources.js";

export function createDesktopNativeLocalization(clientLanguages: readonly string[]) {
  const languages = [...clientLanguages];
  const instance = createLocalization(resolveLocale(undefined, languages), desktopResources);
  return {
    get state() {
      return { locale: instance.resolvedLanguage as AppLocale, clientLanguages: [...languages] };
    },
    restorePreference(preference: LanguagePreference | undefined): void {
      void instance.changeLanguage(resolveLocale(preference, languages));
    },
    setDisplayLocale(locale: AppLocale): void {
      void instance.changeLanguage(locale);
    },
    directoryDialog(kind: "extension" | "folder" | "project"): OpenDialogOptions {
      const t = instance.getFixedT(null, "desktop");
      return {
        title: t(kind === "extension" ? "extensionTitle" : kind==="project"?"projectTitle":"folderTitle"),
        buttonLabel: t(kind === "extension" ? "extensionButton" : kind==="project"?"projectButton":"folderButton"),
        properties: ["openDirectory", "dontAddToRecent"],
      };
    },
    taskProfileTrustText() {
      const t = instance.getFixedT(null, "desktop");
      return {
        title: t("taskProfileTrustTitle"),
        message: t("taskProfileTrustMessage"),
        trustButton: t("taskProfileTrustButton"),
        cancelButton: t("cancel"),
        detail: {
          project: t("taskProfileTrustProject"),
          commands: t("taskProfileTrustCommands"),
          copy: t("taskProfileTrustCopy"),
          reuse: t("taskProfileTrustReuse"),
          digest: t("taskProfileTrustDigest"),
          invalidation: t("taskProfileTrustInvalidation"),
        },
      };
    },
    menuTemplate(platform: NodeJS.Platform): MenuItemConstructorOptions[] {
      const t = instance.getFixedT(null, "desktop");
      const item = (role: NonNullable<MenuItemConstructorOptions["role"]>, key: keyof typeof desktopResources.en.desktop): MenuItemConstructorOptions => ({ role, label: t(key) });
      const separator: MenuItemConstructorOptions = { type: "separator" };
      const mac = platform === "darwin";
      return [
        ...(mac ? [{ role: "appMenu" as const, label: t("menuApp"), submenu: [
          item("about", "menuAbout"), separator,
          { role: "services" as const, label: t("menuServices"), submenu: [] }, separator,
          item("hide", "menuHide"), item("hideOthers", "menuHideOthers"), item("unhide", "menuShowAll"), separator,
          item("quit", "menuQuit"),
        ] }] : []),
        { role: "fileMenu", label: t("menuFile"), submenu: [item("close", "menuClose"), ...(mac ? [] : [separator, item("quit", "menuQuit")])] },
        { role: "editMenu", label: t("menuEdit"), submenu: [
          item("undo", "menuUndo"), item("redo", "menuRedo"), separator,
          item("cut", "menuCut"), item("copy", "menuCopy"), item("paste", "menuPaste"),
          ...(mac ? [item("pasteAndMatchStyle", "menuPasteMatchStyle")] : []),
          item("delete", "menuDelete"), item("selectAll", "menuSelectAll"),
          ...(mac ? [separator, { label: t("menuSpeech"), submenu: [item("startSpeaking", "menuStartSpeaking"), item("stopSpeaking", "menuStopSpeaking")] }] : []),
        ] },
        { role: "viewMenu", label: t("menuView"), submenu: [
          item("reload", "menuReload"), item("forceReload", "menuForceReload"), item("toggleDevTools", "menuDevTools"), separator,
          item("resetZoom", "menuActualSize"), item("zoomIn", "menuZoomIn"), item("zoomOut", "menuZoomOut"), separator,
          item("togglefullscreen", "menuFullscreen"),
        ] },
        { role: "windowMenu", label: t("menuWindow"), submenu: [item("minimize", "menuMinimize"), item("zoom", "menuZoom"),
          ...(mac ? [separator, item("front", "menuFront")] : [item("close", "menuClose")]),
        ] },
        { role: "help", label: t("menuHelp"), submenu: [] },
      ];
    },
  };
}
