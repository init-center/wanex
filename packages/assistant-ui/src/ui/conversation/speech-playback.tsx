import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from "react";
import type {
  AudioSpeechConfigSnapshot,
  Client,
} from "../../client/contracts.js";
import { chunkSpeechText, detectSpeechLanguage, markdownToSpeechText } from "./speech.js";

export const SPEECH_SPEED_STEPS = [0.75, 1, 1.25, 1.5] as const;

export type SpeechPlaybackStatus = "idle" | "loading" | "playing" | "paused" | "error";

export interface SpeechPlaybackContextValue {
  readonly supported: boolean;
  readonly activeId: string | undefined;
  readonly status: SpeechPlaybackStatus;
  readonly speed: number;
  readonly autoSpeakAfterVoiceInput: boolean;
  readonly speak: (messageId: string, markdown: string) => void;
  readonly togglePause: () => void;
  readonly stop: () => void;
  readonly cycleSpeed: () => void;
  readonly syncConfig: (snapshot: AudioSpeechConfigSnapshot) => void;
}

const SpeechPlaybackContext = createContext<SpeechPlaybackContextValue | undefined>(undefined);

function hasBrowserSpeech(): boolean {
  return (
    typeof window !== "undefined" &&
    typeof window.speechSynthesis !== "undefined" &&
    typeof SpeechSynthesisUtterance !== "undefined"
  );
}

function nextSpeedStep(current: number): number {
  for (const step of SPEECH_SPEED_STEPS) {
    if (step > current + 0.01) return step;
  }
  return SPEECH_SPEED_STEPS[0];
}

export function useSpeechPlayback(): SpeechPlaybackContextValue | undefined {
  return useContext(SpeechPlaybackContext);
}

export function SpeechPlaybackProvider({
  client,
  language,
  children,
}: {
  readonly client: Client;
  readonly language?: string;
  readonly children: ReactNode;
}): ReactNode {
  const [config, setConfig] = useState<AudioSpeechConfigSnapshot | undefined>(undefined);
  const [activeId, setActiveId] = useState<string | undefined>(undefined);
  const [status, setStatus] = useState<SpeechPlaybackStatus>("idle");
  const [speed, setSpeed] = useState<number>(1);

  const clientRef = useRef(client);
  clientRef.current = client;
  const languageRef = useRef(language);
  languageRef.current = language;
  const configRef = useRef(config);
  configRef.current = config;
  const speedRef = useRef(speed);
  speedRef.current = speed;

  const runSeqRef = useRef(0);
  const abortRef = useRef<AbortController | undefined>(undefined);
  const audioRef = useRef<HTMLAudioElement | undefined>(undefined);
  const objectUrlRef = useRef<string | undefined>(undefined);
  const engineRef = useRef<"host" | "browser" | undefined>(undefined);

  const cleanupPlaybackResources = useCallback(() => {
    abortRef.current?.abort();
    abortRef.current = undefined;
    const audio = audioRef.current;
    audioRef.current = undefined;
    if (audio !== undefined) {
      try {
        audio.pause();
        audio.src = "";
      } catch {
        // Best-effort audio teardown.
      }
    }
    const url = objectUrlRef.current;
    objectUrlRef.current = undefined;
    if (url !== undefined) {
      URL.revokeObjectURL(url);
    }
    if (engineRef.current === "browser" && hasBrowserSpeech()) {
      try {
        window.speechSynthesis.cancel();
      } catch {
        // Ignore browser speech teardown errors.
      }
    }
    engineRef.current = undefined;
  }, []);

  const stop = useCallback(() => {
    runSeqRef.current += 1;
    cleanupPlaybackResources();
    setActiveId(undefined);
    setStatus("idle");
  }, [cleanupPlaybackResources]);

  const syncConfig = useCallback((snapshot: AudioSpeechConfigSnapshot) => {
    configRef.current = snapshot;
    setConfig(snapshot);
    if (Number.isFinite(snapshot.config.speed)) {
      speedRef.current = snapshot.config.speed;
      setSpeed(snapshot.config.speed);
    }
  }, []);

  useEffect(() => {
    stop();
    if (!client.readAudioSpeechConfig) {
      setConfig(undefined);
      return () => {
        runSeqRef.current += 1;
        cleanupPlaybackResources();
      };
    }
    let live = true;
    void client
      .readAudioSpeechConfig()
      .then((next) => {
        if (!live) return;
        syncConfig(next);
      })
      .catch(() => {
        // Keep browser fallback when config endpoint is temporarily unavailable.
      });
    return () => {
      live = false;
      runSeqRef.current += 1;
      cleanupPlaybackResources();
    };
  }, [client, stop, syncConfig, cleanupPlaybackResources]);

  const speakWithBrowser = useCallback(
    (seq: number, chunks: readonly string[], messageId: string): boolean => {
      if (!hasBrowserSpeech()) return false;
      engineRef.current = "browser";
      setActiveId(messageId);
      setStatus("playing");

      try {
        window.speechSynthesis.cancel();
      } catch {
        // Ignore pre-cancel errors.
      }

      let index = 0;
      const playNext = () => {
        if (runSeqRef.current !== seq) return;
        const chunk = chunks[index];
        if (chunk === undefined) {
          engineRef.current = undefined;
          setActiveId(undefined);
          setStatus("idle");
          return;
        }
        const utterance = new SpeechSynthesisUtterance(chunk);
        utterance.lang = detectSpeechLanguage(chunk, languageRef.current);
        utterance.rate = speedRef.current;
        utterance.onend = () => {
          if (runSeqRef.current !== seq) return;
          index += 1;
          playNext();
        };
        utterance.onerror = () => {
          if (runSeqRef.current !== seq) return;
          engineRef.current = undefined;
          setStatus("error");
        };
        try {
          window.speechSynthesis.speak(utterance);
        } catch {
          if (runSeqRef.current === seq) {
            engineRef.current = undefined;
            setStatus("error");
          }
        }
      };

      playNext();
      return true;
    },
    [],
  );

  const speak = useCallback(
    (messageId: string, markdown: string) => {
      const cleaned = markdownToSpeechText(markdown);
      const chunks = chunkSpeechText(cleaned);
      if (chunks.length === 0) return;

      runSeqRef.current += 1;
      const seq = runSeqRef.current;
      cleanupPlaybackResources();

      const currentConfig = configRef.current;
      const useHost =
        currentConfig?.readiness.ready === true &&
        currentConfig.readiness.engine === "host" &&
        clientRef.current.synthesizeSpeech !== undefined;

      if (!useHost) {
        if (!speakWithBrowser(seq, chunks, messageId)) {
          setActiveId(messageId);
          setStatus("error");
        }
        return;
      }

      engineRef.current = "host";
      setActiveId(messageId);
      setStatus("loading");
      const abort = new AbortController();
      abortRef.current = abort;

      void (async () => {
        try {
          const synthesize = clientRef.current.synthesizeSpeech!;
          for (const chunk of chunks) {
            if (runSeqRef.current !== seq || abort.signal.aborted) return;
            setStatus("loading");
            const result = await synthesize(
              {
                text: chunk,
                speed: speedRef.current,
                ...(currentConfig?.config.voice ? { voice: currentConfig.config.voice } : {}),
              },
              { signal: abort.signal },
            );
            if (runSeqRef.current !== seq || abort.signal.aborted) return;

            const bytesCopy = new Uint8Array(
              result.content.buffer,
              result.content.byteOffset,
              result.content.byteLength,
            ).slice();
            const url = URL.createObjectURL(new Blob([bytesCopy], { type: result.mediaType }));
            objectUrlRef.current = url;
            const audio = new Audio(url);
            audio.playbackRate = speedRef.current;
            audioRef.current = audio;

            await new Promise<void>((resolve, reject) => {
              const onAbort = () => {
                try {
                  audio.pause();
                } catch {
                  // Ignore pause error during abort.
                }
                finish();
              };
              const finish = (err?: Error) => {
                abort.signal.removeEventListener("abort", onAbort);
                audio.onended = null;
                audio.onerror = null;
                audio.onplay = null;
                audio.onpause = null;
                if (audioRef.current === audio) audioRef.current = undefined;
                if (objectUrlRef.current === url) objectUrlRef.current = undefined;
                URL.revokeObjectURL(url);
                if (err) reject(err);
                else resolve();
              };
              abort.signal.addEventListener("abort", onAbort, { once: true });
              audio.onplay = () => {
                if (runSeqRef.current === seq) setStatus("playing");
              };
              audio.onpause = () => {
                if (runSeqRef.current === seq && !audio.ended && !abort.signal.aborted) {
                  setStatus("paused");
                }
              };
              audio.onended = () => finish();
              audio.onerror = () => finish(new Error("Audio playback failed."));
              void audio.play().catch((err) => {
                finish(err instanceof Error ? err : new Error("Audio playback blocked."));
              });
            });
          }

          if (runSeqRef.current === seq) {
            abortRef.current = undefined;
            engineRef.current = undefined;
            setActiveId(undefined);
            setStatus("idle");
          }
        } catch (err) {
          if (runSeqRef.current !== seq || abort.signal.aborted) return;
          const code =
            typeof err === "object" && err !== null && "code" in err
              ? String((err as { code?: unknown }).code ?? "")
              : "";
          if (
            (code === "browser_mode_active" ||
              code === "no_speech_provider" ||
              code === "missing_credential") &&
            speakWithBrowser(seq, chunks, messageId)
          ) {
            return;
          }
          cleanupPlaybackResources();
          setStatus("error");
        }
      })();
    },
    [cleanupPlaybackResources, speakWithBrowser],
  );

  const togglePause = useCallback(() => {
    if (activeId === undefined) return;
    if (engineRef.current === "host" && audioRef.current !== undefined) {
      const audio = audioRef.current;
      if (audio.paused) {
        void audio.play().catch(() => setStatus("error"));
      } else {
        audio.pause();
      }
      return;
    }
    if (engineRef.current === "browser" && hasBrowserSpeech()) {
      if (status === "paused") {
        window.speechSynthesis.resume();
        setStatus("playing");
      } else if (status === "playing") {
        window.speechSynthesis.pause();
        setStatus("paused");
      }
    }
  }, [activeId, status]);

  const cycleSpeed = useCallback(() => {
    const next = nextSpeedStep(speedRef.current);
    speedRef.current = next;
    setSpeed(next);
    if (audioRef.current !== undefined) {
      audioRef.current.playbackRate = next;
    }
  }, []);

  const supported =
    client.synthesizeSpeech !== undefined || hasBrowserSpeech();

  const value = useMemo<SpeechPlaybackContextValue>(
    () => ({
      supported,
      activeId,
      status,
      speed,
      autoSpeakAfterVoiceInput: config?.config.autoSpeakAfterVoiceInput === true,
      speak,
      togglePause,
      stop,
      cycleSpeed,
      syncConfig,
    }),
    [
      supported,
      activeId,
      status,
      speed,
      config?.config.autoSpeakAfterVoiceInput,
      speak,
      togglePause,
      stop,
      cycleSpeed,
      syncConfig,
    ],
  );

  return (
    <SpeechPlaybackContext.Provider value={value}>
      {children}
    </SpeechPlaybackContext.Provider>
  );
}
