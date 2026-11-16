import { Disclosure, DisclosureTrigger } from "../primitives/disclosure.js";
import interactionsStyles from "./interactions.module.css";
import sharedStyles from "../shared/styles.module.css";
import { Check, Wrench } from "../icons/index.js";
import { useState, type FormEvent, type ReactNode } from "react";
import type { ConversationViewModel, Snapshot } from "../../application/model.js";
import type { Client } from "../../client/contracts.js";
import type { ConversationRecoveryItem } from "@wanex/assistant";
import { useAppTranslation } from "../../i18n/provider.js";

export function CapabilityRequestCard({
  request,
  current,
  operationId,
  sessionId,
  client,
  onSnapshot,
  onError,
}: {
  readonly request: ConversationViewModel["historyRows"][number]["capabilityRequests"][number];
  readonly current: boolean;
  readonly operationId?: string;
  readonly sessionId?: string;
  readonly client: Client;
  readonly onSnapshot: (snapshot: Snapshot) => void;
  readonly onError: (message: string) => void;
}): ReactNode {
  const { t } = useAppTranslation("conversation");
  const [modelId, setModelId] = useState("");
  const [busy, setBusy] = useState(false);
  const setupAvailable = current && request.setupRequired && request.operation === "image.generate" && operationId !== undefined && sessionId !== undefined && client.setupImageGenerationAndContinue !== undefined;

  async function setup(event: FormEvent<HTMLFormElement>): Promise<void> {
    event.preventDefault();
    if (!setupAvailable || client.setupImageGenerationAndContinue === undefined || operationId === undefined || sessionId === undefined || modelId.trim().length === 0) return;
    setBusy(true);
    try {
      const result = await client.setupImageGenerationAndContinue({
        operationId,
        sessionId,
        operation: "image.generate",
        imageGenerationModelId: modelId.trim(),
      });
      onSnapshot(result.snapshot);
    } catch (reason) {
      onError(reason instanceof Error ? reason.message : t("capabilityFailed"));
    } finally {
      setBusy(false);
    }
  }

  return (
    <aside className={interactionsStyles["capability-card"]} data-ui-capability={request.operation} data-capability-current={current ? "true" : "false"}>
      <div className={interactionsStyles["card-heading"]}><div><span className={interactionsStyles["eyebrow"]}>{t("capabilityStep")}</span><h2>{request.operation === "image.generate" ? t("imageSetup") : t("capabilitySetup", { operation: request.operation })}</h2></div><Wrench size={16} aria-hidden="true" /></div>
      <ul>{request.requirements.map((item) => <li key={`${item.requirement}:${item.status}`}><span className={interactionsStyles["capability-status"]} data-ui-capability-status={item.status} />{t(`capabilityStatuses.${item.status}`)}<Disclosure><DisclosureTrigger>{t("diagnostics")}</DisclosureTrigger><p>{item.reason}</p></Disclosure></li>)}</ul>
      {setupAvailable ? (
        <form className={interactionsStyles["capability-form"]} data-ui-capability-form onSubmit={(event) => void setup(event)}>
          <label><span>{t("imageModel")}</span><input data-ui-field value={modelId} onChange={(event) => setModelId(event.target.value)} placeholder={t("modelId")} required maxLength={256} /></label>
          <button type="submit" disabled={busy || modelId.trim().length === 0}><Check size={14} /> {t("configureContinue")}</button>
        </form>
      ) : request.setupRequired ? <p className={sharedStyles["muted"]}>{t("capabilitySettings")}</p> : null}
    </aside>
  );
}
