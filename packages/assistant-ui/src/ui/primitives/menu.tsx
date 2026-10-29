import * as Dropdown from "@radix-ui/react-dropdown-menu";
import { Check, ChevronRight } from "../icons/index.js";
import type { ComponentProps, ReactNode } from "react";
import { usePortalContainer } from "./portal.js";
import styles from "./styles.module.css";

export const Menu = Dropdown.Root;
export const MenuTrigger = Dropdown.Trigger;
export const MenuSub = Dropdown.Sub;

export function MenuContent({
  label,
  side = "top",
  align = "start",
  children,
  onKeyDownCapture,
  ...rest
}: {
  readonly label: string;
  readonly side?: "top" | "bottom" | "left" | "right";
  readonly align?: "start" | "center" | "end";
  readonly children: ReactNode;
} & Omit<ComponentProps<typeof Dropdown.Content>, "children" | "side" | "align">): ReactNode {
  return (
    <Dropdown.Portal container={usePortalContainer()}>
      <Dropdown.Content
        className={styles.menu}
        aria-label={label}
        side={side}
        align={align}
        sideOffset={8}
        collisionPadding={12}
        {...rest}
        onKeyDownCapture={event => {
          if (event.currentTarget.dataset.state === "closed") { event.preventDefault(); event.stopPropagation(); }
          else onKeyDownCapture?.(event);
        }}
      >
        {children}
      </Dropdown.Content>
    </Dropdown.Portal>
  );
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
} & Omit<ComponentProps<typeof Dropdown.SubTrigger>, "children" | "className">): ReactNode {
  return (
    <Dropdown.SubTrigger className={`${styles.menuItem}${className === undefined ? "" : ` ${className}`}`} {...rest}>
      {icon === undefined ? null : <span className={styles.menuIcon} aria-hidden="true">{icon}</span>}
      <span className={styles.menuText}>
        <span className={styles.menuTitle}>{title}</span>
        {description === undefined ? null : <span className={styles.menuDescription}>{description}</span>}
      </span>
      <span className={styles.menuIndicator} aria-hidden="true">{children ?? <ChevronRight size={15} />}</span>
    </Dropdown.SubTrigger>
  );
}

export function MenuSubContent({
  label,
  children,
  onKeyDownCapture,
  ...rest
}: {
  readonly label: string;
  readonly children: ReactNode;
} & Omit<ComponentProps<typeof Dropdown.SubContent>, "children">): ReactNode {
  return (
    <Dropdown.Portal container={usePortalContainer()}>
      <Dropdown.SubContent
        className={styles.menu}
        aria-label={label}
        sideOffset={6}
        alignOffset={-4}
        collisionPadding={12}
        {...rest}
        onKeyDownCapture={event => {
          if (event.currentTarget.dataset.state === "closed") { event.preventDefault(); event.stopPropagation(); }
          else onKeyDownCapture?.(event);
        }}
      >
        {children}
      </Dropdown.SubContent>
    </Dropdown.Portal>
  );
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
} & Omit<ComponentProps<typeof Dropdown.Item>, "children" | "onSelect" | "disabled" | "className">): ReactNode {
  return (
    <Dropdown.Item
      className={`${styles.menuItem}${className === undefined ? "" : ` ${className}`}`}
      data-tone={tone}
      {...(disabled === undefined ? {} : { disabled })}
      onSelect={onSelect}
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
  return <Dropdown.Label className={styles.menuLabel}>{children}</Dropdown.Label>;
}

export function MenuSeparator(): ReactNode {
  return <Dropdown.Separator className={styles.menuSeparator} />;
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
  return <Dropdown.RadioGroup value={value} onValueChange={onValueChange}>{children}</Dropdown.RadioGroup>;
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
    <Dropdown.RadioItem className={`${styles.menuItem}${className === undefined ? "" : ` ${className}`}`} data-tone={tone} value={value} title={hint} {...rest}>
      {icon === undefined ? null : <span className={styles.menuIcon} aria-hidden="true">{icon}</span>}
      <span className={styles.menuText}>
        <span className={styles.menuTitle}>{title}</span>
        {description === undefined ? null : <span className={styles.menuDescription}>{description}</span>}
      </span>
      <span className={styles.menuIndicator} aria-hidden="true">
        <Dropdown.ItemIndicator><Check size={16} /></Dropdown.ItemIndicator>
      </span>
    </Dropdown.RadioItem>
  );
}
