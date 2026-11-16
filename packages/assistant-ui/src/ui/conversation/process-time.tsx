import { RollingValue } from "../primitives/rolling-value.js";
import activityStyles from "./activity.module.css";
import { useEffect, useState, type ReactNode } from "react";
import { useAppTranslation } from "../../i18n/provider.js";
import { createAppI18n } from "../../i18n/instance.js";
import type { TFunction } from "i18next";

export function formatProcessDuration(milliseconds: number, translate?: TFunction<"conversation">, locale = "en"): string {
  const t = translate ?? createAppI18n("en").getFixedT(null, "conversation");
  const seconds = Math.floor(milliseconds / 1000);
  return seconds < 1 ? t("lessSecond") : seconds < 60 ? t("seconds", { count: seconds })
    : t("minutesSeconds", { minutes: new Intl.NumberFormat(locale).format(Math.floor(seconds / 60)), seconds: seconds % 60 });
}

export function ProcessElapsed({ active, createdAt, finishedAt }: {
  readonly active: boolean;
  readonly createdAt?: number;
  readonly finishedAt?: number;
}): ReactNode {
  const { t, i18n } = useAppTranslation("conversation");
  const [now, setNow] = useState(() => Date.now());
  const validStart = createdAt !== undefined && Number.isFinite(createdAt) && createdAt >= 0;
  const live = active && validStart && finishedAt === undefined;
  useEffect(() => {
    if (!live) return;
    let timer: ReturnType<typeof setInterval> | undefined;
    const clear = () => { clearInterval(timer); timer = undefined; };
    const refresh = () => {
      clear();
      if (document.visibilityState === "hidden") return;
      setNow(Date.now());
      // Timestamp subtraction catches delayed ticks; this never polls the Host.
      timer = setInterval(() => setNow(Date.now()), 1000);
    };
    refresh();
    document.addEventListener("visibilitychange", refresh);
    return () => { clear(); document.removeEventListener("visibilitychange", refresh); };
  }, [live, createdAt]);
  const end = finishedAt ?? now;
  if (!active || !validStart || !Number.isFinite(end) || end - createdAt < 1000) return null;
  return <span role="timer" aria-live="off" aria-label={t("elapsedLabel")}
    title={t("elapsedLabel")} className={activityStyles["process-elapsed"]} data-ui-process-elapsed>
    <RollingValue>{` \u00b7 ${t("elapsed", { duration: formatProcessDuration(end - createdAt, t, i18n.language) })}`}</RollingValue>
  </span>;
}
