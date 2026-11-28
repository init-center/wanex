import { useLayoutEffect, useState, type ReactNode } from "react";
import styles from "./segmented.module.css";

export function Segmented<T extends string>({ label, value, options, onChange, disabled, block = false, preference, className, rootDataAttr, optionDataAttr }: {
  readonly label: string;
  readonly value: T;
  readonly options: readonly { readonly value: T; readonly label: ReactNode; readonly disabled?: boolean }[];
  readonly onChange: (value: T) => void;
  readonly disabled?: boolean;
  readonly block?: boolean;
  readonly preference?: string;
  readonly className?: string;
  readonly rootDataAttr?: string;
  readonly optionDataAttr?: string;
}) {
  const root = useSegmentedThumb(value);
  const rootAttrs = rootDataAttr ? { [rootDataAttr]: value } : {};
  return <div ref={root} className={className ? `${styles.root} ${className}` : styles.root} role="group" aria-label={label} data-block={block || undefined} {...rootAttrs}>
    <span className={styles.thumb} aria-hidden="true"/>
    {options.map(option => <button key={option.value} type="button" aria-pressed={option.value === value}
      data-ui-preference={preference} data-ui-preference-value={preference ? option.value : undefined}
      {...(optionDataAttr ? { [optionDataAttr]: option.value } : {})}
      disabled={disabled || option.disabled} onClick={() => onChange(option.value)}>{option.label}</button>)}
  </div>;
}

export function useSegmentedThumb(value: string) {
  const [node, setNode] = useState<HTMLDivElement | null>(null);
  useLayoutEffect(() => {
    if (!node) return;
    const sync = () => {
      const selected = node.querySelector<HTMLElement>('[aria-pressed="true"], [aria-selected="true"]');
      if (!selected) return;
      node.style.setProperty("--thumb-x", `${selected.offsetLeft}px`);
      node.style.setProperty("--thumb-w", `${selected.offsetWidth}px`);
    };
    sync();
    if (typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(sync);
    observer.observe(node);
    for (const child of node.querySelectorAll("button")) observer.observe(child);
    return () => observer.disconnect();
  }, [value, node]);
  return setNode;

}
