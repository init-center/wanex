import { useEffect, useRef, useState, type ReactNode } from "react";
import type { ProviderRunGateViewModel, Snapshot } from "../../application/model.js";
import type { Client, DiscoveredLocalProviderServer } from "../../client/contracts.js";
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
  client,
  onConnected,
}: {
  readonly status: ProviderRunGateViewModel["status"];
  readonly onConnect: () => void;
  readonly client?: Client;
  readonly onConnected?: (snapshot: Snapshot) => void;
}): ReactNode {
  const { t } = useAppTranslation("conversation");
  const needsKey = status === "missing_required_credential";
  const [localServers, setLocalServers] = useState<readonly DiscoveredLocalProviderServer[]>([]);
  const [connectingId, setConnectingId] = useState<string | undefined>(undefined);
  const [connectError, setConnectError] = useState<string | undefined>(undefined);
  const activeRef = useRef(true);
  const connectingRef = useRef(false);

  useEffect(() => {
    activeRef.current = true;
    connectingRef.current = false;
    setConnectingId(undefined);
    setConnectError(undefined);
    const discover = client?.discoverLocalProviders;
    if (needsKey || !discover || !client?.configureProviderConnection) {
      setLocalServers([]);
      return () => {
        activeRef.current = false;
      };
    }
    const controller = new AbortController();
    void discover({ signal: controller.signal })
      .then((servers) => {
        if (!activeRef.current || controller.signal.aborted) return;
        setLocalServers(servers);
      })
      .catch(() => {
        if (!activeRef.current || controller.signal.aborted) return;
        setLocalServers([]);
      });
    return () => {
      activeRef.current = false;
      controller.abort();
    };
  }, [client, needsKey]);

  async function connectLocalServer(server: DiscoveredLocalProviderServer): Promise<void> {
    if (!client?.configureProviderConnection || connectingRef.current) return;
    connectingRef.current = true;
    setConnectingId(server.id);
    setConnectError(undefined);
    try {
      const result = await client.configureProviderConnection({
        action: "connect",
        connectionId: `connection_${crypto.randomUUID()}`,
        presetId: "openai-compatible",
        baseUrl: server.baseUrl,
        credential: server.id,
      });
      if (!activeRef.current) return;
      if (result.snapshot) {
        onConnected?.(result.snapshot);
      } else {
        const snapshot = await client.readSnapshot();
        if (activeRef.current) onConnected?.(snapshot);
      }
    } catch {
      if (activeRef.current) {
        setConnectError(t("onboardingLocalConnectFailed", { name: server.label }));
      }
    } finally {
      connectingRef.current = false;
      if (activeRef.current) setConnectingId(undefined);
    }
  }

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
          disabled={connectingId !== undefined}
          onClick={onConnect}
        >
          {t(needsKey ? "onboardingFixCredential" : "onboardingConnectAction")}
        </button>
      </div>
      {localServers.length > 0 ? (
        <div className={styles.localSection} data-ui-onboarding-local-servers>
          <span className={styles.localHeading}>{t("onboardingLocalDetected")}</span>
          <div className={styles.localList}>
            {localServers.map((server) => {
              const busy = connectingId !== undefined;
              const isConnecting = connectingId === server.id;
              return (
                <div
                  key={server.id}
                  className={styles.localRow}
                  data-ui-onboarding-local-server={server.id}
                >
                  <span className={styles.localDot} aria-hidden="true" />
                  <span className={styles.localMeta}>
                    <strong>{server.label}</strong>
                    {server.models.length > 0 ? (
                      <small>{t("onboardingLocalModelCount", { count: server.models.length })}</small>
                    ) : null}
                  </span>
                  <button
                    type="button"
                    className={buttons.button}
                    data-size="compact"
                    data-ui-action="onboarding-connect-local"
                    data-ui-local-server={server.id}
                    disabled={busy}
                    onClick={() => void connectLocalServer(server)}
                  >
                    {t(isConnecting ? "onboardingLocalConnecting" : "onboardingLocalConnect")}
                  </button>
                </div>
              );
            })}
          </div>
          {connectError ? (
            <p className={styles.localError} role="alert" data-ui-onboarding-local-error>
              {connectError}
            </p>
          ) : null}
        </div>
      ) : null}
    </section>
  );
}
