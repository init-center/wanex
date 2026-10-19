import * as ScrollArea from "@radix-ui/react-scroll-area";
import { forwardRef, type ComponentPropsWithoutRef } from "react";
import { classes } from "../classes.js";

export const ConversationScrollArea = forwardRef<HTMLDivElement, ComponentPropsWithoutRef<typeof ScrollArea.Viewport>>(
  function ConversationScrollArea({ children, ...props }, ref) {
    return <ScrollArea.Root className={classes("timeline-frame")} type="hover" scrollHideDelay={400}>
      <ScrollArea.Viewport {...props} ref={ref} tabIndex={0}>{children}</ScrollArea.Viewport>
      <ScrollArea.Scrollbar orientation="vertical" className={classes("timeline-scrollbar")} data-ui-scrollbar>
        <ScrollArea.Thumb className={classes("timeline-thumb")} />
      </ScrollArea.Scrollbar>
    </ScrollArea.Root>;
  },
);
