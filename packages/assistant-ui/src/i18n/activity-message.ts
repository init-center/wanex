import type { ConversationActivityMessage, ConversationActivityDisplayValue } from "@wanex/assistant";
import type { TFunction } from "i18next";

export function activityMessage(message: ConversationActivityMessage, t: TFunction<"activity">, locale: string): string {
  const { code, ...parameters } = message;
  const values = Object.fromEntries(Object.entries(parameters).map(([key, value]) => [key,
    typeof value === "number" && key !== "count" ? new Intl.NumberFormat(locale).format(value) : value,
  ]));
  const translate = t as (key: string, options?: Readonly<Record<string, string | number>>) => string;
  return translate(code, values);
}

export function activityValue(value: ConversationActivityDisplayValue, t: TFunction<"activity">, locale: string): string {
  if (value.type === "message") return activityMessage(value.message, t, locale);
  return value.type === "number" ? new Intl.NumberFormat(locale).format(value.value) : value.text;
}
