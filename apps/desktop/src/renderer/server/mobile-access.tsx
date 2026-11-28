import {
  Check,
  CheckCircle2,
  Copy,
  Devices,
  RefreshCw,
} from "@wanex/assistant-ui/icons";
import { EditorDialog, Select, Switch } from "@wanex/assistant-ui/client";
import { MagicTreeQr, type MagicTreeQrLabels } from "@wanex/assistant-ui/magic-tree-qr";
import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import type {
  DesktopMobileAccessRendererBridge,
  MobileAccessState,
  MobilePairingChallenge,
} from "../../mobile/bridge.js";
import { useDesktopTranslation } from "../i18n.js";

function formatPairCode(code: string): string {
  return code.length === 6 ? `${code.slice(0, 3)} ${code.slice(3)}` : code;
}

function formatCountdown(remainingMs: number): string {
  const totalSec = Math.max(0, Math.ceil(remainingMs / 1000));
  const min = Math.floor(totalSec / 60);
  const sec = totalSec % 60;
  return `${min}:${sec.toString().padStart(2, "0")}`;
}

export function MobileAccessSection({
  client,
}: {
  readonly client: DesktopMobileAccessRendererBridge;
}): ReactNode {
  const t = useDesktopTranslation();
  const [state, setState] = useState<MobileAccessState>();
  const [selectedHost, setSelectedHost] = useState<string>("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();
  const [copiedUrl, setCopiedUrl] = useState(false);
  const [pairing, setPairing] = useState<MobilePairingChallenge>();
  const [pairingLoading, setPairingLoading] = useState(false);
  const [pairingOpen, setPairingOpen] = useState(false);
  const [pairedDeviceName, setPairedDeviceName] = useState<string>();
  const [now, setNow] = useState(() => Date.now());
  const deviceIdsBeforePair = useRef<ReadonlySet<string>>(new Set());
  const pairingOpenRef = useRef(pairingOpen);
  pairingOpenRef.current = pairingOpen;
  const pairedDeviceNameRef = useRef(pairedDeviceName);
  pairedDeviceNameRef.current = pairedDeviceName;

  useEffect(() => {
    let active = true;
    void client
      .readState()
      .then((next) => {
        if (!active) return;
        setState(next);
        if (next.lanAddresses[0]?.address) {
          setSelectedHost((prev) =>
            next.lanAddresses.some((item) => item.address === prev)
              ? prev
              : next.lanAddresses[0]!.address,
          );
        }
      })
      .catch(() => {
        if (active) setError(t("mobileLoadFailed"));
      });
    const unsubscribe = client.subscribeChanged((next) => {
      if (!active) return;
      setState(next);
      if (next.lanAddresses[0]?.address) {
        setSelectedHost((prev) =>
          next.lanAddresses.some((item) => item.address === prev)
            ? prev
            : next.lanAddresses[0]!.address,
        );
      }
      if (pairingOpenRef.current && pairedDeviceNameRef.current === undefined) {
        const added = next.devices.find(
          (device) => !deviceIdsBeforePair.current.has(device.deviceId),
        );
        if (added) {
          setPairedDeviceName(added.name);
        }
      }
    });
    return () => {
      active = false;
      unsubscribe();
    };
  }, [client, t]);

  useEffect(() => {
    if (!pairingOpen || !pairing || pairedDeviceName !== undefined) return;
    setNow(Date.now());
    const timer = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(timer);
  }, [pairingOpen, pairing, pairedDeviceName]);

  const activeUrl = useMemo(() => {
    if (!state?.running || state.port === undefined) return "";
    const host =
      selectedHost && state.lanAddresses.some((item) => item.address === selectedHost)
        ? selectedHost
        : state.lanAddresses[0]?.address ?? "127.0.0.1";
    return `http://${host}:${state.port}`;
  }, [state, selectedHost]);

  const mobileQrLabels = useMemo<MagicTreeQrLabels>(
    () => ({
      showTree: t("mobileQrShowTree"),
      showFlat: t("mobileQrShowFlat"),
      useClassic: t("mobileQrUseClassic"),
      useTree: t("mobileQrUseTree"),
    }),
    [t],
  );

  const requestNewPairing = useCallback(
    async (hostOverride?: string) => {
      setPairingLoading(true);
      setError(undefined);
      try {
        const next = await client.createPairing(hostOverride ?? (selectedHost || undefined));
        setPairing(next);
        setPairedDeviceName(undefined);
        setNow(Date.now());
      } catch (reason) {
        setError(reason instanceof Error ? reason.message : t("mobilePairingFailed"));
      } finally {
        setPairingLoading(false);
      }
    },
    [client, selectedHost, t],
  );

  async function toggleEnabled(enabled: boolean): Promise<void> {
    if (busy) return;
    setBusy(true);
    setError(undefined);
    try {
      const next = await client.setEnabled(enabled);
      setState(next);
      if (next.lanAddresses[0]?.address && !selectedHost) {
        setSelectedHost(next.lanAddresses[0].address);
      }
      if (!enabled) {
        setPairingOpen(false);
        setPairing(undefined);
      }
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : t("mobileToggleFailed"));
    } finally {
      setBusy(false);
    }
  }

  async function openPairingDialog(): Promise<void> {
    deviceIdsBeforePair.current = new Set(state?.devices.map((item) => item.deviceId) ?? []);
    setPairedDeviceName(undefined);
    setPairingOpen(true);
    await requestNewPairing();
  }

  async function handleRevoke(deviceId: string): Promise<void> {
    if (busy) return;
    setBusy(true);
    setError(undefined);
    try {
      const next = await client.revokeDevice(deviceId);
      setState(next);
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : t("mobileRevokeFailed"));
    } finally {
      setBusy(false);
    }
  }

  async function copyText(text: string): Promise<void> {
    try {
      await navigator.clipboard.writeText(text);
      setCopiedUrl(true);
      window.setTimeout(() => setCopiedUrl(false), 1800);
    } catch {
      // Clipboard unavailable.
    }
  }

  const remainingMs = pairing ? Math.max(0, pairing.expiresAt - now) : 0;
  const expired = pairing !== undefined && remainingMs <= 0 && pairedDeviceName === undefined;

  return (
    <div className="mobile-access-section" data-ui-mobile-access>
      <h3 className="mobile-access-heading">{t("mobileAccess")}</h3>
      <div className="connections-list">
        <div className="server-profile-item mobile-access-row">
          <span
            className="connection-mark"
            data-muted={state?.running ? undefined : "true"}
            aria-hidden="true"
          >
            <Devices size={18} />
          </span>
          <span className="server-profile-copy">
            <span>{t("mobileAccessTitle")}</span>
            <small>{t("mobileAccessHint")}</small>
          </span>
          <Switch
            aria-label={t("mobileAccessTitle")}
            checked={state?.enabled === true}
            disabled={busy || state === undefined}
            data-ui-mobile-toggle
            onChange={(event) => void toggleEnabled(event.target.checked)}
          />
        </div>

        {state?.running ? (
          <div className="server-profile-item mobile-access-row" data-ui-mobile-address-row>
            <span className="server-profile-copy">
              <span className="mobile-url-line">
                <span className="mobile-ready-dot" aria-hidden="true" />
                <code className="mobile-url-code">{activeUrl}</code>
                {state.lanAddresses.length > 1 ? (
                  <Select
                    variant="pill"
                    name="mobile-nic"
                    label={t("mobileNetworkAddress")}
                    value={selectedHost}
                    options={state.lanAddresses.map((nic) => ({
                      value: nic.address,
                      label: `${nic.address} (${nic.interfaceName})`,
                    }))}
                    onValueChange={setSelectedHost}
                  />
                ) : null}
              </span>
              <small>{t("mobileSameWifiHint")}</small>
            </span>
            <div className="mobile-row-actions">
              <button
                type="button"
                className="connection-button"
                data-ui-mobile-copy-url
                onClick={() => void copyText(activeUrl)}
              >
                {copiedUrl ? <Check size={14} /> : <Copy size={14} />}
                {copiedUrl ? t("mobileCopied") : t("mobileCopyUrl")}
              </button>
              <button
                type="button"
                className="connection-button"
                data-primary
                data-ui-mobile-pair
                disabled={busy}
                onClick={() => void openPairingDialog()}
              >
                {t("mobilePairPhone")}
              </button>
            </div>
          </div>
        ) : null}

        {state?.devices.map((device) => (
          <div
            className="server-profile-item mobile-access-row"
            key={device.deviceId}
            data-ui-mobile-device={device.deviceId}
          >
            <span className="connection-mark" data-muted="true" aria-hidden="true">
              <Devices size={16} />
            </span>
            <span className="server-profile-copy">
              <span>{device.name}</span>
              <small>
                {t("mobileLastActive", {
                  time: new Date(device.lastSeenAt).toLocaleString(),
                })}
              </small>
            </span>
            <button
              type="button"
              className="connection-button"
              data-quiet
              data-ui-mobile-revoke={device.deviceId}
              disabled={busy}
              onClick={() => void handleRevoke(device.deviceId)}
            >
              {t("mobileRevoke")}
            </button>
          </div>
        ))}
      </div>

      {error || state?.error ? (
        <p className="mobile-access-error" role="alert">
          {error ?? state?.error}
        </p>
      ) : null}

      {pairingOpen ? (
        <EditorDialog
          title={t("mobilePairPhone")}
          closeLabel={t("close")}
          busy={pairingLoading}
          onClose={() => setPairingOpen(false)}
        >
          <div className="mobile-pair-dialog" data-ui-mobile-pair-dialog>
            {pairedDeviceName !== undefined ? (
              <div className="mobile-pair-done" data-ui-mobile-pair-success>
                <span className="mobile-pair-done-mark" aria-hidden="true">
                  <CheckCircle2 size={24} />
                </span>
                <strong>{t("mobilePairedTitle")}</strong>
                <p>{t("mobilePairedDetail", { name: pairedDeviceName })}</p>
              </div>
            ) : (
              <>
                <div className="mobile-qr-stage">
                  {pairing ? (
                    <div className="mobile-qr-wrap" data-ui-mobile-qr>
                      <MagicTreeQr
                        text={pairing.pairUrl}
                        label={t("mobileQrLabel")}
                        size={236}
                        labels={mobileQrLabels}
                      />
                    </div>
                  ) : null}
                  {pairing ? (
                    <div className="mobile-code-block">
                      <span className="mobile-code-value" data-ui-mobile-code>
                        {formatPairCode(pairing.code)}
                      </span>
                      <small>
                        {expired
                          ? t("mobileCodeExpired")
                          : t("mobileCodeExpires", { time: formatCountdown(remainingMs) })}
                      </small>
                    </div>
                  ) : null}
                </div>
                <p className="mobile-pair-hint">{t("mobilePairSteps")}</p>
              </>
            )}

            <footer className="mobile-pair-actions">
              {pairedDeviceName === undefined ? (
                <>
                  <button
                    type="button"
                    className="connection-button"
                    data-quiet
                    disabled={pairingLoading}
                    data-ui-mobile-refresh-code
                    onClick={() => void requestNewPairing()}
                  >
                    <RefreshCw size={14} />
                    {t("mobileRefreshCode")}
                  </button>
                  <button
                    type="button"
                    className="connection-button"
                    data-primary
                    onClick={() => setPairingOpen(false)}
                  >
                    {t("close")}
                  </button>
                </>
              ) : (
                <button
                  type="button"
                  className="connection-button"
                  data-primary
                  onClick={() => setPairingOpen(false)}
                >
                  {t("mobileDone")}
                </button>
              )}
            </footer>
          </div>
        </EditorDialog>
      ) : null}
    </div>
  );
}
