/** Join resolved classes. CSS Modules own names, exports and conditional variants. */
export function cx(...values: readonly (string | false | null | undefined)[]): string {
  return values.filter(value => typeof value === "string" && value.length > 0).join(" ");
}
