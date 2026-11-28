export { App } from "../ui/shell/app.js";
export { installScrollReveal } from "../ui/shared/scroll-reveal.js";
export { createHttpClient } from "./http-client.js";
export { projectSurfaceEvent } from "./surface-events.js";
export { mountClient } from "./mount.js";
export type * from "./contracts.js";
export { ComposerContextChip } from "../ui/composer/context-chip.js";
export { SettingsConfirmation } from "../ui/settings/confirmation.js";
export { SettingsHeading } from "../ui/settings/heading.js";
export { EditorDialog } from "../ui/primitives/editor-dialog.js";
export { Select, type SelectOption } from "../ui/primitives/select.js";
export { Switch } from "../ui/primitives/switch.js";
export {
  encodeQrMatrix,
  encodeQrRoundedSvg,
  encodeQrSvg,
  gfMul,
  rsEncode,
  type QrMatrix,
  type QrRoundedSvgData,
  type QrSvgData,
} from "../ui/primitives/qr-svg.js";
export {
  MagicTreeQr,
  QrCode,
  type MagicTreeQrLabels,
  type MagicTreeQrProps,
} from "../ui/primitives/magic-tree-qr.js";
export { MarkdownCodeBlock } from "../ui/conversation/markdown-code.js";
export { ConversationRichText } from "../ui/conversation/markdown.js";
export {
  ScreenCaptureContext,
  useScreenCapture,
  type ScreenCaptureAttemptResult,
  type ScreenCaptureContextValue,
} from "../ui/composer/capture-context.js";
export {
  useVoiceInput,
  formatVoiceDuration,
  type UseVoiceInputResult,
  type VoiceInputError,
  type VoiceInputErrorCode,
  type VoiceInputState,
} from "../ui/composer/use-voice-input.js";
export { FileDiffView } from "../ui/conversation/file-diff.js";
export { useListLayoutMotion } from "../ui/primitives/use-list-layout-motion.js";
export { Disclosure, DisclosureTrigger } from "../ui/primitives/disclosure.js";
export { AppLanguageProvider, useAppTranslation } from "../i18n/provider.js";
export { createAppI18n } from "../i18n/instance.js";
export type { AppLocale } from "../i18n/locale.js";
export {
  CardInteractionContext,
  PopoutCardContext,
  type CardInteractionContextValue,
  type CardProtocol,
  type PopoutCardContextValue,
  type PopoutCardTarget,
} from "../ui/cards/card-context.js";
export { CardFrame } from "../ui/cards/card-frame.js";
export { A2uiCard } from "../ui/cards/a2ui-card.js";
export { McpAppCard } from "../ui/cards/mcp-app-card.js";
export { HtmlArtifactCard } from "../ui/cards/html-artifact-card.js";
export {
  appendAssistantPart,
  assistantStreamText,
  checkpointAssistantStream,
  reconnectAssistantStream,
  type AssistantStream,
} from "../application/conversation/stream.js";
export {
  Menu,
  MenuContent,
  MenuItem,
  MenuLabel,
  MenuRadioGroup,
  MenuRadioItem,
  MenuSeparator,
  MenuTrigger,
} from "../ui/primitives/menu.js";
