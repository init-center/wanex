import conversationStyles from "../conversation/styles.module.css";
import { ScrollArea } from "@base-ui/react/scroll-area";
import { CSPProvider } from "@base-ui/react/csp-provider";
import { forwardRef, type ComponentPropsWithoutRef, type ReactNode } from "react";
export const ConversationScrollArea = forwardRef<HTMLDivElement, ComponentPropsWithoutRef<typeof ScrollArea.Viewport> & { readonly overlay?: ReactNode }>(
  function ConversationScrollArea({ children, overlay, ...props }, ref) {
    return <CSPProvider disableStyleElements><ScrollArea.Root className={conversationStyles["timeline-frame"]}>
      <ScrollArea.Viewport {...props} ref={ref} tabIndex={0}>
        <ScrollArea.Content style={{ minWidth: 0, display: "flow-root" }}>{children}</ScrollArea.Content>
      </ScrollArea.Viewport>
      <ScrollArea.Scrollbar orientation="vertical" className={conversationStyles["timeline-scrollbar"]} data-ui-scrollbar><ScrollArea.Thumb className={conversationStyles["timeline-thumb"]}/></ScrollArea.Scrollbar>
      {overlay}
    </ScrollArea.Root></CSPProvider>;
  },
);
