import { createLocalization } from "@wanex/assistant/localization";
import { en } from "./en.js";
import { zhCN } from "./zh-CN.js";
import type { AppLocale } from "./locale.js";
import { conversationEn, conversationZhCN } from "./conversation.js";
import { permissionsEn, permissionsZhCN } from "./permissions.js";
import type { Resource } from "i18next";
import { changesEn, changesZhCN } from "./changes.js";
import { shellEn, shellZhCN } from "./shell.js";
import { settingsEn, settingsZhCN } from "./settings.js";
import { workflowsEn, workflowsZhCN } from "./workflows.js";
import { commandsEn, commandsZhCN } from "./commands.js";
import { controlsEn, controlsZhCN } from "./controls.js";
import { activityEn, activityZhCN } from "./activity.js";

export const appResources = {
  en: { ...en, conversation: conversationEn, permissions: permissionsEn, changes: changesEn, shell: shellEn,
    settings: settingsEn, workflows: workflowsEn, commands: commandsEn, controls: controlsEn, activity: activityEn },
  "zh-CN": { ...zhCN, conversation: conversationZhCN, permissions: permissionsZhCN, changes: changesZhCN, shell: shellZhCN,
    settings: settingsZhCN, workflows: workflowsZhCN, commands: commandsZhCN, controls: controlsZhCN, activity: activityZhCN },
};

declare module "@wanex/assistant/localization" {
  interface TranslationNamespaces { operations: typeof en.operations }
}

export function createAppI18n(locale: AppLocale, resources: Resource = {}) {
  return createLocalization(locale, {
    en: { ...appResources.en, ...resources.en },
    "zh-CN": { ...appResources["zh-CN"], ...resources["zh-CN"] },
  });
}
