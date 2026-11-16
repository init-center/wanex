import { useState, type ReactNode } from "react";

/** Pay the first-mount cost on demand, then retain the reader's local state. */
export function DeferredMount({ active, children }: { readonly active: boolean; readonly children: () => ReactNode }): ReactNode {
  const [visited, setVisited] = useState(active);
  if (active && !visited) setVisited(true);
  return active || visited ? children() : null;
}
