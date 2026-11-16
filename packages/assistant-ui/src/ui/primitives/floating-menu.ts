/** Assign the prototype's sequential delay across semantic group wrappers too. */
export function orderFloatingMenuEntries(node: HTMLElement | null): void {
  node?.querySelectorAll<HTMLElement>("[data-ui-menu-entry]").forEach((entry, index) => {
    const value = String(index);
    if (entry.style.getPropertyValue("--menu-index") !== value) entry.style.setProperty("--menu-index", value);
  });
}
