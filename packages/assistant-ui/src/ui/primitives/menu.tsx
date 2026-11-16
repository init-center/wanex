import { Menu as Dropdown } from "@base-ui/react/menu";
import { CSPProvider } from "@base-ui/react/csp-provider";
import { Check, ChevronRight } from "../icons/index.js";
import type { ComponentProps, ReactNode, ReactElement } from "react";
import { usePortalContainer } from "./portal.js";
import styles from "./styles.module.css";
import { orderFloatingMenuEntries } from "./floating-menu.js";

export const Menu = Dropdown.Root;
export function MenuTrigger({ children, ...props }: Omit<ComponentProps<typeof Dropdown.Trigger>, "render" | "children"> & { readonly children: ReactElement }) {
  return <Dropdown.Trigger {...props} render={children} />;
}
export const MenuSub = Dropdown.SubmenuRoot;

export function MenuContent({ label, side = "top", align = "start", children, ...rest }: {
  readonly label: string; readonly side?: "top" | "bottom" | "left" | "right";
  readonly align?: "start" | "center" | "end"; readonly children: ReactNode;
} & Omit<ComponentProps<typeof Dropdown.Popup>, "children">): ReactNode {
  return <CSPProvider disableStyleElements><Dropdown.Portal container={usePortalContainer()}>
    <Dropdown.Positioner side={side} align={align} sideOffset={8} collisionPadding={12} className={styles.positioner}>
      <Dropdown.Popup ref={node => orderFloatingMenuEntries(node)} className={styles.menu} aria-label={label} {...rest}>{children}</Dropdown.Popup>
    </Dropdown.Positioner>
  </Dropdown.Portal></CSPProvider>;
}

export function MenuSubTrigger({
  icon,
  title,
  description,
  className,
  children,
  ...rest
}: {
  readonly icon?: ReactNode;
  readonly title: string;
  readonly description?: string;
  readonly className?: string;
  readonly children?: ReactNode;
} & Omit<ComponentProps<typeof Dropdown.SubmenuTrigger>, "children" | "className">): ReactNode {
  return (
    <Dropdown.SubmenuTrigger data-ui-menu-entry className={`${styles.menuItem}${className === undefined ? "" : ` ${className}`}`} {...rest}>
      {icon === undefined ? null : <span className={styles.menuIcon} aria-hidden="true">{icon}</span>}
      <span className={styles.menuText}>
        <span className={styles.menuTitle}>{title}</span>
        {description === undefined ? null : <span className={styles.menuDescription}>{description}</span>}
      </span>
      <span className={styles.menuIndicator} aria-hidden="true">{children ?? <ChevronRight size={15} />}</span>
    </Dropdown.SubmenuTrigger>
  );
}

export function MenuSubContent({ label, children, ...rest }: {
  readonly label: string; readonly children: ReactNode;
} & Omit<ComponentProps<typeof Dropdown.Popup>, "children">): ReactNode {
  return <CSPProvider disableStyleElements><Dropdown.Portal container={usePortalContainer()}>
    <Dropdown.Positioner side="right" align="start" sideOffset={6} collisionPadding={12} className={styles.positioner}>
      <Dropdown.Popup ref={node => orderFloatingMenuEntries(node)} className={styles.menu} aria-label={label} {...rest}>{children}</Dropdown.Popup>
    </Dropdown.Positioner>
  </Dropdown.Portal></CSPProvider>;
}

export function MenuItem({
  icon,
  title,
  description,
  trailing,
  tone = "default",
  disabled,
  onSelect,
  className,
  ...rest
}: {
  readonly icon?: ReactNode;
  readonly title: string;
  readonly description?: string;
  readonly trailing?: ReactNode;
  readonly tone?: "default" | "danger";
  readonly disabled?: boolean;
  readonly onSelect: () => void;
  readonly className?: string;
} & Omit<ComponentProps<typeof Dropdown.Item>, "children" | "onClick" | "disabled" | "className">): ReactNode {
  return (
    <Dropdown.Item
      render={<button type="button" />}
      nativeButton
      data-ui-menu-entry
      className={`${styles.menuItem}${className === undefined ? "" : ` ${className}`}`}
      data-tone={tone}
      {...(disabled === undefined ? {} : { disabled })}
      onClick={() => onSelect()}
      {...rest}
    >
      {icon === undefined ? null : <span className={styles.menuIcon} aria-hidden="true">{icon}</span>}
      <span className={styles.menuText}>
        <span className={styles.menuTitle}>{title}</span>
        {description === undefined ? null : <span className={styles.menuDescription}>{description}</span>}
      </span>
      {trailing === undefined ? null : <span className={styles.menuIndicator}>{trailing}</span>}
    </Dropdown.Item>
  );
}

export function MenuLabel({ children }: { readonly children: ReactNode }): ReactNode {
  return <div className={styles.menuLabel} data-ui-menu-entry role="presentation">{children}</div>;
}

export function MenuSeparator(): ReactNode {
  return <Dropdown.Separator className={styles.menuSeparator} data-ui-menu-entry />;
}

export function MenuRadioGroup({
  value,
  onValueChange,
  children,
}: {
  readonly value: string;
  readonly onValueChange: (value: string) => void;
  readonly children: ReactNode;
}): ReactNode {
  return <Dropdown.RadioGroup value={value} onValueChange={(nextValue) => onValueChange(nextValue)}>{children}</Dropdown.RadioGroup>;
}

export function MenuRadioItem({
  value,
  icon,
  title,
  hint,
  description,
  tone = "default",
  className,
  ...rest
}: {
  readonly value: string;
  readonly icon?: ReactNode;
  readonly title: string;
  readonly hint?: string;
  readonly description?: string;
  readonly tone?: "default" | "danger";
  readonly className?: string;
} & Omit<ComponentProps<typeof Dropdown.RadioItem>, "children" | "value" | "className">): ReactNode {
  return (
    <Dropdown.RadioItem closeOnClick data-ui-menu-entry className={`${styles.menuItem}${className === undefined ? "" : ` ${className}`}`} data-tone={tone} value={value} title={hint} {...rest}>
      {icon === undefined ? null : <span className={styles.menuIcon} aria-hidden="true">{icon}</span>}
      <span className={styles.menuText}>
        <span className={styles.menuTitle}>{title}</span>
        {description === undefined ? null : <span className={styles.menuDescription}>{description}</span>}
      </span>
      <span className={styles.menuIndicator} aria-hidden="true">
        <Dropdown.RadioItemIndicator><Check size={16} /></Dropdown.RadioItemIndicator>
      </span>
    </Dropdown.RadioItem>
  );
}
