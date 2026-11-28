import { useCallback, useEffect, useRef, useState } from "react";

export interface VoiceConfigDialogOptions<TSnapshot, TSaveRequest> {
  readonly ownerKey: unknown;
  readonly readConfig: (() => Promise<TSnapshot>) | undefined;
  readonly saveConfig: ((request: TSaveRequest) => Promise<TSnapshot>) | undefined;
  readonly loadErrorMessage: string;
  readonly saveErrorMessage: string;
  readonly onHydrate: (snapshot: TSnapshot | undefined, preferCustomWhenUnready?: boolean) => void;
  readonly onLoaded?: (snapshot: TSnapshot) => void;
  readonly onSaved?: (snapshot: TSnapshot) => void;
  readonly onOpenChange?: (open: boolean) => void;
  readonly onBeforeClose?: () => void;
  readonly openRequestId?: number;
}

/**
 * Shared config-loading, dialog open/close, and guarded submit controller for
 * VoiceInputPurposeRow and VoiceOutputPurposeRow.
 * Keeps `t` and callback props in refs so language changes never reload config
 * or force-close an open dialog with unsaved edits, and guards async submit
 * completions against unmount or client swaps.
 */
export function useVoiceConfigDialog<TSnapshot, TSaveRequest>(
  options: VoiceConfigDialogOptions<TSnapshot, TSaveRequest>,
) {
  const { ownerKey, readConfig, saveConfig, openRequestId } = options;
  const [snapshot, setSnapshot] = useState<TSnapshot>();
  const [loading, setLoading] = useState(true);
  const [open, setOpen] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string>();
  const [savedToast, setSavedToast] = useState(false);

  const handledRequestId = useRef<number | undefined>(undefined);
  const epochRef = useRef(0);
  const mountedRef = useRef(true);
  const latestRef = useRef(options);
  latestRef.current = options;

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      epochRef.current += 1;
    };
  }, []);

  useEffect(() => {
    const epoch = ++epochRef.current;
    if (!readConfig) {
      setLoading(false);
      return;
    }
    setLoading(true);
    setOpen(false);
    latestRef.current.onOpenChange?.(false);
    void readConfig()
      .then((next) => {
        if (!mountedRef.current || epochRef.current !== epoch) return;
        setSnapshot(next);
        latestRef.current.onHydrate(next);
        latestRef.current.onLoaded?.(next);
      })
      .catch(() => {
        if (mountedRef.current && epochRef.current === epoch) {
          setError(latestRef.current.loadErrorMessage);
        }
      })
      .finally(() => {
        if (mountedRef.current && epochRef.current === epoch) {
          setLoading(false);
        }
      });
  }, [ownerKey, readConfig]);

  useEffect(() => {
    if (openRequestId === undefined || loading || handledRequestId.current === openRequestId) {
      return;
    }
    handledRequestId.current = openRequestId;
    latestRef.current.onHydrate(snapshot, true);
    setOpen(true);
    latestRef.current.onOpenChange?.(true);
  }, [openRequestId, loading, snapshot]);

  const openDialog = useCallback(() => {
    latestRef.current.onHydrate(snapshot);
    setOpen(true);
    latestRef.current.onOpenChange?.(true);
  }, [snapshot]);

  const closeDialog = useCallback(() => {
    if (saving) return;
    latestRef.current.onBeforeClose?.();
    setOpen(false);
    latestRef.current.onOpenChange?.(false);
  }, [saving]);

  const submitConfig = useCallback(
    async (request: TSaveRequest) => {
      if (!saveConfig || saving) return;
      const epoch = epochRef.current;
      setSaving(true);
      setError(undefined);
      try {
        const next = await saveConfig(request);
        if (!mountedRef.current || epochRef.current !== epoch) return;
        setSnapshot(next);
        latestRef.current.onHydrate(next);
        latestRef.current.onSaved?.(next);
        setOpen(false);
        latestRef.current.onOpenChange?.(false);
        setSavedToast(true);
      } catch (reason) {
        if (!mountedRef.current || epochRef.current !== epoch) return;
        setError(
          reason instanceof Error ? reason.message : latestRef.current.saveErrorMessage,
        );
      } finally {
        if (mountedRef.current && epochRef.current === epoch) {
          setSaving(false);
        }
      }
    },
    [saveConfig, saving],
  );

  return {
    snapshot,
    loading,
    open,
    saving,
    error,
    setError,
    savedToast,
    setSavedToast,
    openDialog,
    closeDialog,
    submitConfig,
  };
}
