/** Exercise the public disclosure control instead of mutating native details state. */
export function disclosureOpen(node: Element | null | undefined): boolean | undefined {
  const trigger = node?.querySelector(":scope > [data-ui-disclosure-trigger]");
  return trigger ? trigger.getAttribute("aria-expanded") === "true" : undefined;
}
export function setDisclosureOpen(node: Element | null | undefined, open: boolean): void {
  const trigger = node?.querySelector<HTMLButtonElement>(":scope > [data-ui-disclosure-trigger]");
  if (!trigger) throw new Error("Missing disclosure trigger");
  if ((trigger.getAttribute("aria-expanded") === "true") !== open) trigger.click();
}
