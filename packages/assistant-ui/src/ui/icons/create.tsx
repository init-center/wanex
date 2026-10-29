import { forwardRef, type SVGProps } from "react";
import { HugeiconsIcon, type IconSvgElement } from "@hugeicons/react";

export type IconProps = Omit<SVGProps<SVGSVGElement>, "ref" | "children" | "strokeWidth"> & {
  readonly size?: number | string;
  readonly strokeWidth?: number;
  readonly absoluteStrokeWidth?: boolean;
};

/** Keep product roles, accessibility and sizing independent of a vendor's component API. */
export function createIcon(name: string, shape: IconSvgElement, source = "hugeicons") {
  const Icon = forwardRef<SVGSVGElement, IconProps>(function Icon({ size = 24, strokeWidth = 1.75, ...props }, ref) {
    return <HugeiconsIcon
      aria-hidden={props["aria-label"] || props["aria-labelledby"] ? undefined : true}
      focusable="false"
      {...props}
      ref={ref}
      size={size}
      strokeWidth={strokeWidth}
      icon={shape}
      data-ui-icon={name}
      data-ui-icon-source={source}
    />;
  });
  Icon.displayName = name;
  return Icon;
}
