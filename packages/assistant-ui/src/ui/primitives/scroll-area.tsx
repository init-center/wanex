import * as ScrollArea from "@radix-ui/react-scroll-area";
import { forwardRef, type ComponentPropsWithoutRef, type ReactNode } from "react";
import { documentStyleNonce } from "./style-nonce.js";
import { classes } from "../classes.js";

export const ConversationScrollArea = forwardRef<HTMLDivElement, ComponentPropsWithoutRef<typeof ScrollArea.Viewport> & { readonly overlay?: ReactNode }>(
  function ConversationScrollArea({ children, overlay, ...props }, ref) {
    return <ScrollArea.Root className={classes("timeline-frame")} type="hover" scrollHideDelay={400}>
      <ScrollArea.Viewport nonce={documentStyleNonce()} {...props} ref={ref} tabIndex={0}>{children}</ScrollArea.Viewport>
      <ScrollArea.Scrollbar orientation="vertical" className={classes("timeline-scrollbar")} data-ui-scrollbar>
        <ScrollArea.Thumb className={classes("timeline-thumb")} />
      </ScrollArea.Scrollbar>
      {overlay}
    </ScrollArea.Root>;
  },
);
