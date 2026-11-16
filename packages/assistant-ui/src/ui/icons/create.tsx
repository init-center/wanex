import { createElement, forwardRef, type SVGProps } from "react";
import type { LucideIcon } from "lucide-react";

export type IconProps = Omit<SVGProps<SVGSVGElement>, "ref" | "children" | "strokeWidth"> & {
  readonly size?: number | string;
  readonly strokeWidth?: number;
  readonly absoluteStrokeWidth?: boolean;
};

/** Keep product roles, accessibility and sizing independent of a vendor's component API. */
export function createIcon(name: string, shape: readonly (readonly [string, Readonly<Record<string, string>>])[]) {
  const Icon = forwardRef<SVGSVGElement, IconProps>(function Icon({ size = 24, strokeWidth = 1.75, absoluteStrokeWidth, ...props }, ref) {
    return <svg
      aria-hidden={props["aria-label"] || props["aria-labelledby"] ? undefined : true}
      focusable="false"
      {...props}
      ref={ref}
      width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor"
      strokeLinecap="round" strokeLinejoin="round"
      strokeWidth={absoluteStrokeWidth ? Number(strokeWidth) * 24 / Number(size) : strokeWidth}
      data-ui-icon={name}
      data-ui-icon-source="wanex"
    >{shape.map(([tag, attributes]) => createElement(tag, attributes))}</svg>;
  });
  Icon.displayName = name;
  return Icon;
}

export function productIcon(name: string, Source: LucideIcon) {
  const Icon = forwardRef<SVGSVGElement, IconProps>(function Icon({ size = 24, strokeWidth = 1.75, ...props }, ref) {
    return <Source aria-hidden={props["aria-label"] || props["aria-labelledby"] ? undefined : true}
      focusable="false" {...props} ref={ref} size={size} strokeWidth={strokeWidth}
      data-ui-icon={name} data-ui-icon-source="lucide" />;
  });
  Icon.displayName = name;
  return Icon;
}
