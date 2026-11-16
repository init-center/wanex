import { Collapsible } from "@base-ui/react/collapsible";
import { Children, type ComponentProps, type ReactNode } from "react";
import { cx } from "../cx.js";
import styles from "./disclosure.module.css";
export function Disclosure({ children, ...props }: Omit<ComponentProps<typeof Collapsible.Root>, "children"> & { readonly children: ReactNode }) {
  const [trigger, ...content] = Children.toArray(children);
  return <DisclosureRoot {...props} data-ui-disclosure>{trigger}<DisclosurePanel>{content}</DisclosurePanel></DisclosureRoot>;
}
export function DisclosureRoot(props: ComponentProps<typeof Collapsible.Root>) {
  return <Collapsible.Root {...props} />;
}
export function DisclosurePanel({ className, children, ...props }: Omit<ComponentProps<typeof Collapsible.Panel>, "className" | "keepMounted" | "render" | "children"> & { readonly className?: string; readonly children: ReactNode | ((presented: boolean) => ReactNode) }) {
  // Base UI owns exit completion, including reduced motion and interrupted exits.
  // Presentation may outlive open; callers must still stop reads when closed.
  return <Collapsible.Panel {...props} keepMounted className={cx(styles.panel, className)} render={panelProps => <div {...panelProps}><div className={styles.content}>{typeof children === "function" ? children(!panelProps.hidden) : children}</div></div>} />;
}
export function DisclosureTrigger(props: ComponentProps<typeof Collapsible.Trigger>) {
  return <Collapsible.Trigger {...props} data-ui-disclosure-trigger/>;
}
