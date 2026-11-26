import type { ReactNode } from "react";
import type { ProviderRunGateViewModel } from "../../application/model.js";
import { useAppTranslation } from "../../i18n/provider.js";
import { ModelChip } from "../icons/index.js";
import buttons from "../primitives/styles.module.css";
import styles from "./onboarding.module.css";

/**
 * Calm first-run setup prompt rendered on the empty conversation stage when
 * no active provider endpoint or required API key is configured yet.
 */
export function ProviderOnboardingCard({
  status,
  onConnect,
}: {
  readonly status: ProviderRunGateViewModel["status"];
  readonly onConnect: () => void;
}): ReactNode {
  const { t } = useAppTranslation("conversation");
  const needsKey = status === "missing_required_credential";
  return (
    <section
      className={styles.onboarding}
      aria-label={t(needsKey ? "onboardingKeyTitle" : "onboardingTitle")}
      data-ui-provider-onboarding={status}
    >
      <div className={styles.card}>
        <div className={styles.lead}>
          <span className={styles.mark} aria-hidden="true">
            <ModelChip size={18} />
          </span>
          <div className={styles.copy}>
            <strong>{t(needsKey ? "onboardingKeyTitle" : "onboardingTitle")}</strong>
            <p>{t(needsKey ? "onboardingKeyDescription" : "onboardingDescription")}</p>
            <div className={styles.tags} aria-hidden="true">
              <span className={styles.tag}>{t("onboardingCloudTag")}</span>
              <span className={styles.tag}>{t("onboardingLocalTag")}</span>
            </div>
          </div>
        </div>
        <button
          type="button"
          className={`${buttons.button} ${styles.action}`}
          data-variant="primary"
          data-ui-action="onboarding-connect-provider"
          onClick={onConnect}
        >
          {t(needsKey ? "onboardingFixCredential" : "onboardingConnectAction")}
        </button>
      </div>
    </section>
  );
}
