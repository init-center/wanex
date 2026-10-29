import { forwardRef } from "react";
import { Atom as LucideAtom } from "lucide-react";
import type { IconProps } from "./create.js";

// The user chose Lucide's continuous orbital silhouette for model response.
export const Atom = forwardRef<SVGSVGElement, IconProps>(function Atom({ size = 24, strokeWidth = 1.75, ...props }, ref) {
  return <LucideAtom
    aria-hidden={props["aria-label"] || props["aria-labelledby"] ? undefined : true}
    focusable="false"
    {...props}
    ref={ref}
    size={size}
    strokeWidth={strokeWidth}
    data-ui-icon="Atom"
    data-ui-icon-source="lucide"
  />;
});
