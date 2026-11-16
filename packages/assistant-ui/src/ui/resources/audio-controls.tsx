import { useLayoutEffect, useRef, useState, type AudioHTMLAttributes, type ReactNode } from "react";
import { useAppTranslation } from "../../i18n/provider.js";
import { Pause, Play } from "../icons/index.js";
import styles from "./styles.module.css";

/** The ticks show playback position, never invented audio amplitude. */
export function AudioControls({ label, mediaProps, ready }: {
  readonly label: string;
  readonly mediaProps: AudioHTMLAttributes<HTMLAudioElement>;
  readonly ready: boolean;
}): ReactNode {
  const { t } = useAppTranslation("resources");
  const audio = useRef<HTMLAudioElement>(null);
  const toggleButton = useRef<HTMLButtonElement>(null);
  useLayoutEffect(() => {
    if (ready && document.activeElement === audio.current?.parentElement) toggleButton.current?.focus();
  }, [ready]);
  const [playing, setPlaying] = useState(false);
  const [position, setPosition] = useState(0);
  const [duration, setDuration] = useState(0);
  const [failed, setFailed] = useState(false);
  function sync(): void {
    const element = audio.current;
    if (!element) return;
    setPosition(Number.isFinite(element.currentTime) ? element.currentTime : 0);
    setDuration(Number.isFinite(element.duration) && element.duration > 0 ? element.duration : 0);
  }
  function seek(value: number): void {
    const element = audio.current;
    if (!element) return;
    try { element.currentTime = value; sync(); } catch { setFailed(true); }
  }
  async function toggle(): Promise<void> {
    const element = audio.current;
    if (!element) return;
    if (playing) element.pause();
    else {
      setFailed(false);
      try { await element.play(); } catch { setFailed(true); }
    }
  }
  return <>
    <audio ref={audio} {...mediaProps} controls={false} tabIndex={-1} className={styles["audio-native"]}
      onLoadedMetadata={event => { mediaProps.onLoadedMetadata?.(event); sync(); }}
      onCanPlay={event => { mediaProps.onCanPlay?.(event); sync(); }}
      onTimeUpdate={sync} onDurationChange={sync}
      onPlay={event => { mediaProps.onPlay?.(event); setPlaying(true); setFailed(false); }}
      onPause={event => { mediaProps.onPause?.(event); setPlaying(false); }}
      onEnded={() => { setPlaying(false); sync(); }}/>
    <button ref={toggleButton} type="button" className={styles["audio-toggle"]} data-ui-audio-toggle aria-label={t(playing ? "pauseAudioLabel" : "playAudioLabel", { label })} disabled={!ready} onClick={() => void toggle()}>
      {playing ? <Pause size={14} fill="currentColor"/> : <Play size={14} fill="currentColor"/>}
    </button>
    <label className={styles["audio-progress"]}>
      <span className={styles["audio-ticks"]} aria-hidden="true">{Array.from({ length: 24 }, (_, index) => <i key={index} data-played={duration > 0 && index / 24 < position / duration ? "" : undefined}/>)}</span>
      <input type="range" min={0} max={duration || 1} step={0.1} value={Math.min(position, duration || 1)} disabled={!duration || !ready}
        aria-label={t("audioPosition", { label })} aria-valuetext={`${time(position)} / ${duration ? time(duration) : t("unknownDuration")}`}
        onKeyDown={event => {
          if (event.key !== "Home" && event.key !== "End") return;
          event.preventDefault(); seek(event.key === "Home" ? 0 : duration);
        }}
        onChange={event => seek(Number(event.currentTarget.value))}/>
    </label>
    <span className={styles["audio-time"]} data-ui-audio-time>{time(position)} / {duration ? time(duration) : "—"}</span>
    {failed && <span className={styles["audio-error"]} role="status">{t("audioPlaybackFailed")}</span>}
  </>;
}
function time(value: number): string {
  const seconds = Math.max(0, Math.floor(value));
  return `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, "0")}`;
}
