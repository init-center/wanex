import composerStyles from "./styles.module.css";
import { ChevronDown } from "../icons/index.js";
import { forwardRef, type ComponentPropsWithoutRef, type ReactNode } from "react";

/** A quiet pill that opens a menu describing where or with what the next message runs. */
export const ComposerContextChip = forwardRef<
  HTMLButtonElement,
  Omit<ComponentPropsWithoutRef<"button">, "children"> & {
    readonly icon: ReactNode;
    readonly label: string;
    readonly busy?: boolean;
  }
>(function ComposerContextChip({ icon, label, busy = false, ...rest }, ref) {
  return (
    <button ref={ref} type="button" className={composerStyles["context-chip"]} aria-busy={busy} {...rest}>
      {icon}
      <span>{label}</span>
      <ChevronDown size={13} aria-hidden="true" />
    </button>
  );
});
