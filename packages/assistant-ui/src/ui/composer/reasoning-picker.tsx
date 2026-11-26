import composerStyles from "./styles.module.css";
import { ChevronDown, Sparkles } from "../icons/index.js";
import type { ReactNode } from "react";
import type { Snapshot } from "../../application/model.js";
import type { conversationModelEndpoints } from "../../application/conversation/endpoints.js";
import { useAppTranslation } from "../../i18n/provider.js";
import type { DispatchAction } from "../shared/action.js";
import {
  Menu,
  MenuContent,
  MenuLabel,
  MenuRadioGroup,
  MenuRadioItem,
  MenuTrigger,
} from "../primitives/menu.js";

export function ComposerReasoningPicker({
  snapshot,
  endpoints,
  busy,
  dispatch,
  onSelect,
}: {
  readonly onSelect?: (optionId: string | null) => void;
  readonly snapshot: Snapshot;
  readonly endpoints: ReturnType<typeof conversationModelEndpoints>;
  readonly busy: boolean;
  readonly dispatch: DispatchAction;
}): ReactNode {
  const { t } = useAppTranslation("controls");
  const endpoint = endpoints.find(
    (endpoint) => endpoint.id === snapshot.view.settings.profile.activeModelEndpointId,
  );
  const capability = endpoint?.model.reasoning;
  if (endpoint === undefined || capability === undefined || capability.options.length === 0)
    return null;
  const known = ["none", "minimal", "low", "medium", "high", "xhigh", "max"] as const;
  const label = (id: string): string => {
    if (id === "default") return t("reasoningDefault");
    const option = capability.options.find((option) => option.id === id);
    if (typeof option?.value === "number") return t("reasoningBudget", { count: option.value });
    return known.includes(id as (typeof known)[number])
      ? t(`reasoningLevels.${id as (typeof known)[number]}`)
      : id;
  };
  const selected = endpoint.reasoningOptionId ?? "default";
  return (
    <Menu modal={false}>
      <MenuTrigger>
        <button
          type="button"
          className={composerStyles["model-picker"]}
          data-ui-reasoning-selector
          aria-label={t("reasoningIntensity")}
          title={`${t("reasoningIntensity")}: ${label(selected)}`}
          disabled={busy || endpoint.endpointDigest === undefined}
        >
          <Sparkles size={14} data-ui-reasoning-icon aria-hidden="true" />
          <span>{label(selected)}</span>
          <ChevronDown size={14} aria-hidden="true" />
        </button>
      </MenuTrigger>
      <MenuContent
        label={t("reasoningIntensity")}
        align="end"
        key={endpoint.id + ":" + endpoint.endpointDigest}
      >
        <MenuLabel>{t("reasoningIntensity")}</MenuLabel>
        <MenuRadioGroup
          value={selected}
          onValueChange={(id) => {
            if (id === selected || endpoint.endpointDigest === undefined) return;
            if (onSelect) onSelect(id === "default" ? null : id);
            else
              void dispatch({
                type: "set-active-model-endpoint",
                input: {
                  endpointId: endpoint.id,
                  reasoning: {
                    optionId: id === "default" ? null : id,
                    expectedDigest: endpoint.endpointDigest,
                  },
                },
              });
          }}
        >
          <MenuRadioItem
            value="default"
            title={t("reasoningDefault")}
            data-ui-reasoning-option="default"
          />
          {capability.options.map((option) => (
            <MenuRadioItem
              key={option.id}
              value={option.id}
              title={label(option.id)}
              data-ui-reasoning-option={option.id}
            />
          ))}
        </MenuRadioGroup>
      </MenuContent>
    </Menu>
  );
}

export function ComposerReasoningNotice({
  snapshot,
  endpoints,
  busy,
  dispatch,
}: {
  readonly snapshot: Snapshot;
  readonly endpoints: ReturnType<typeof conversationModelEndpoints>;
  readonly busy: boolean;
  readonly dispatch: DispatchAction;
}): ReactNode {
  const { t } = useAppTranslation("controls");
  const endpoint = endpoints.find(
    (endpoint) => endpoint.id === snapshot.view.settings.profile.activeModelEndpointId,
  );
  if (endpoint?.reasoningNotice === undefined || endpoint.endpointDigest === undefined) return null;
  const previous = endpoint.reasoningNotice.previousOptionId;
  const known = ["none", "minimal", "low", "medium", "high", "xhigh", "max"] as const;
  const label = known.includes(previous as (typeof known)[number])
    ? t(`reasoningLevels.${previous as (typeof known)[number]}`)
    : previous;
  return (
    <div className={composerStyles["reasoning-notice"]} role="status" data-ui-reasoning-notice>
      <span>{t("reasoningChoiceReset", { level: label })}</span>
      <button
        type="button"
        disabled={busy}
        data-ui-reasoning-notice-dismiss
        onClick={() =>
          void dispatch({
            type: "set-active-model-endpoint",
            input: {
              endpointId: endpoint.id,
              reasoning: { optionId: null, expectedDigest: endpoint.endpointDigest! },
            },
          })
        }
      >
        {t("reasoningAcknowledge")}
      </button>
    </div>
  );
}
