import { useCallback, useEffect, useRef, useState } from "react";
import type { Client } from "../../client/contracts.js";

export type VoiceInputState = "idle" | "requesting" | "recording" | "transcribing";

export type VoiceInputErrorCode =
  | "permission_denied"
  | "unsupported"
  | "no_provider"
  | "empty"
  | "failed";

export interface VoiceInputError {
  readonly code: VoiceInputErrorCode;
  readonly detail?: string;
}

export interface UseVoiceInputResult {
  readonly supported: boolean;
  readonly state: VoiceInputState;
  readonly elapsedSeconds: number;
  readonly error: VoiceInputError | undefined;
  readonly start: () => Promise<void>;
  readonly stop: () => void;
  readonly cancel: () => void;
  readonly clearError: () => void;
}

const MAX_RECORDING_SECONDS = 180;
const PREFERRED_AUDIO_MIME_TYPES = [
  "audio/webm;codecs=opus",
  "audio/webm",
  "audio/mp4",
  "audio/ogg;codecs=opus",
  "audio/ogg",
] as const;

export function formatVoiceDuration(seconds: number): string {
  const safe = Math.max(0, Math.floor(seconds));
  const mins = Math.floor(safe / 60);
  const secs = safe % 60;
  return `${mins}:${String(secs).padStart(2, "0")}`;
}

function pickAudioMimeType(): string | undefined {
  if (typeof MediaRecorder === "undefined" || typeof MediaRecorder.isTypeSupported !== "function") {
    return undefined;
  }
  for (const candidate of PREFERRED_AUDIO_MIME_TYPES) {
    if (MediaRecorder.isTypeSupported(candidate)) return candidate;
  }
  return undefined;
}

function classifyTranscriptionError(error: unknown): VoiceInputError {
  const code =
    typeof error === "object" && error !== null && "code" in error
      ? String((error as { code?: unknown }).code ?? "")
      : "";
  const message = error instanceof Error ? error.message : String(error ?? "");
  if (
    code === "no_transcription_provider" ||
    code === "missing_credential" ||
    /no_transcription_provider/i.test(message)
  ) {
    return { code: "no_provider", detail: message };
  }
  return { code: "failed", ...(message.length > 0 ? { detail: message } : {}) };
}

function isPermissionDeniedError(error: unknown): boolean {
  if (typeof error !== "object" || error === null) return false;
  const name = "name" in error ? String((error as { name?: unknown }).name ?? "") : "";
  return name === "NotAllowedError" || name === "PermissionDeniedError" || name === "SecurityError";
}

export function useVoiceInput(options: {
  readonly client: Pick<Client, "transcribeAudio" | "readAudioTranscriptionConfig">;
  readonly language?: string;
  readonly onTranscript: (text: string) => void;
}): UseVoiceInputResult {
  const [state, setState] = useState<VoiceInputState>("idle");
  const [elapsedSeconds, setElapsedSeconds] = useState(0);
  const [error, setError] = useState<VoiceInputError | undefined>(undefined);

  const clientRef = useRef(options.client);
  clientRef.current = options.client;
  const languageRef = useRef(options.language);
  languageRef.current = options.language;
  const onTranscriptRef = useRef(options.onTranscript);
  onTranscriptRef.current = options.onTranscript;

  const streamRef = useRef<MediaStream | undefined>(undefined);
  const recorderRef = useRef<MediaRecorder | undefined>(undefined);
  const chunksRef = useRef<Blob[]>([]);
  const timerRef = useRef<ReturnType<typeof setInterval> | undefined>(undefined);
  const cancelledRef = useRef(false);
  const busyRef = useRef(false);
  const mountedRef = useRef(true);

  const stopTimer = useCallback(() => {
    if (timerRef.current !== undefined) {
      clearInterval(timerRef.current);
      timerRef.current = undefined;
    }
  }, []);

  const releaseStream = useCallback(() => {
    const stream = streamRef.current;
    streamRef.current = undefined;
    if (stream !== undefined) {
      for (const track of stream.getTracks()) {
        try {
          track.stop();
        } catch {
          // Best-effort track teardown.
        }
      }
    }
  }, []);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      busyRef.current = false;
      cancelledRef.current = true;
      stopTimer();
      const recorder = recorderRef.current;
      recorderRef.current = undefined;
      if (recorder !== undefined && recorder.state !== "inactive") {
        try {
          recorder.stop();
        } catch {
          // Ignore teardown errors.
        }
      }
      releaseStream();
    };
  }, [releaseStream, stopTimer]);

  const supported =
    options.client.transcribeAudio !== undefined &&
    typeof navigator !== "undefined" &&
    typeof navigator.mediaDevices?.getUserMedia === "function" &&
    typeof MediaRecorder !== "undefined";

  const clearError = useCallback(() => {
    setError(undefined);
  }, []);

  const cancel = useCallback(() => {
    cancelledRef.current = true;
    busyRef.current = false;
    stopTimer();
    const recorder = recorderRef.current;
    recorderRef.current = undefined;
    if (recorder !== undefined && recorder.state !== "inactive") {
      try {
        recorder.stop();
      } catch {
        // Ignore stop errors.
      }
    }
    chunksRef.current = [];
    releaseStream();
    if (mountedRef.current) {
      setState("idle");
      setElapsedSeconds(0);
    }
  }, [releaseStream, stopTimer]);

  const stop = useCallback(() => {
    stopTimer();
    const recorder = recorderRef.current;
    if (recorder !== undefined && recorder.state !== "inactive") {
      try {
        recorder.stop();
      } catch {
        cancel();
      }
    }
  }, [cancel, stopTimer]);

  const start = useCallback(async () => {
    if (busyRef.current) return;
    if (!supported || clientRef.current.transcribeAudio === undefined) {
      setError({ code: "unsupported" });
      return;
    }

    busyRef.current = true;
    setError(undefined);
    cancelledRef.current = false;
    chunksRef.current = [];
    setState("requesting");

    // Pre-flight readiness check before opening the microphone so users never
    // record a full sentence only to discover no STT provider is configured.
    if (clientRef.current.readAudioTranscriptionConfig !== undefined) {
      try {
        const snapshot = await clientRef.current.readAudioTranscriptionConfig();
        if (!mountedRef.current || cancelledRef.current) {
          busyRef.current = false;
          return;
        }
        if (!snapshot.readiness.ready) {
          busyRef.current = false;
          setState("idle");
          setError({ code: "no_provider" });
          return;
        }
      } catch {
        // If readiness check fails transiently, fall through and let transcription report accurately.
      }
    }

    let stream: MediaStream;
    try {
      stream = await navigator.mediaDevices.getUserMedia({ audio: true });
    } catch (err) {
      busyRef.current = false;
      if (!mountedRef.current) return;
      setState("idle");
      setError(
        isPermissionDeniedError(err)
          ? { code: "permission_denied" }
          : { code: "failed", detail: err instanceof Error ? err.message : String(err) },
      );
      return;
    }

    if (!mountedRef.current || cancelledRef.current) {
      busyRef.current = false;
      for (const track of stream.getTracks()) track.stop();
      return;
    }

    streamRef.current = stream;
    const mimeType = pickAudioMimeType();
    let recorder: MediaRecorder;
    try {
      recorder =
        mimeType === undefined
          ? new MediaRecorder(stream)
          : new MediaRecorder(stream, { mimeType });
    } catch (err) {
      busyRef.current = false;
      releaseStream();
      setState("idle");
      setError({ code: "failed", detail: err instanceof Error ? err.message : String(err) });
      return;
    }

    recorderRef.current = recorder;
    recorder.ondataavailable = (event: BlobEvent) => {
      if (event.data && event.data.size > 0) {
        chunksRef.current.push(event.data);
      }
    };

    recorder.onstop = () => {
      stopTimer();
      recorderRef.current = undefined;
      releaseStream();
      const wasCancelled = cancelledRef.current;
      const recordedChunks = chunksRef.current;
      chunksRef.current = [];
      if (wasCancelled || !mountedRef.current) {
        busyRef.current = false;
        if (mountedRef.current) {
          setState("idle");
          setElapsedSeconds(0);
        }
        return;
      }

      const resolvedMime =
        recorder.mimeType || mimeType || recordedChunks[0]?.type || "audio/webm";
      const blob = new Blob(recordedChunks, { type: resolvedMime });
      if (blob.size === 0) {
        busyRef.current = false;
        setState("idle");
        setElapsedSeconds(0);
        setError({ code: "empty" });
        return;
      }

      setState("transcribing");
      void (async () => {
        try {
          const transcribe = clientRef.current.transcribeAudio;
          if (transcribe === undefined) {
            throw new Error("Audio transcription is unavailable.");
          }
          const bytes = new Uint8Array(await blob.arrayBuffer());
          const result = await transcribe.call(clientRef.current, {
            content: bytes,
            mediaType: resolvedMime,
            ...(languageRef.current === undefined ? {} : { language: languageRef.current }),
          });
          if (!mountedRef.current || cancelledRef.current) return;
          busyRef.current = false;
          setState("idle");
          setElapsedSeconds(0);
          if (result.text.trim().length === 0) {
            setError({ code: "empty" });
            return;
          }
          onTranscriptRef.current(result.text.trim());
        } catch (err) {
          if (!mountedRef.current || cancelledRef.current) return;
          busyRef.current = false;
          setState("idle");
          setElapsedSeconds(0);
          setError(classifyTranscriptionError(err));
        }
      })();
    };

    recorder.onerror = () => {
      busyRef.current = false;
      stopTimer();
      recorderRef.current = undefined;
      releaseStream();
      if (mountedRef.current) {
        setState("idle");
        setElapsedSeconds(0);
        setError({ code: "failed" });
      }
    };

    setElapsedSeconds(0);
    setState("recording");
    recorder.start(250);
    timerRef.current = setInterval(() => {
      setElapsedSeconds((prev) => {
        const next = prev + 1;
        if (next >= MAX_RECORDING_SECONDS) {
          stop();
        }
        return next;
      });
    }, 1_000);
  }, [releaseStream, stop, stopTimer, supported]);

  return {
    supported,
    state,
    elapsedSeconds,
    error,
    start,
    stop,
    cancel,
    clearError,
  };
}
