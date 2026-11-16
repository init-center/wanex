import { createPortal } from "react-dom";
import { useEffect, useLayoutEffect, useRef, useState, type RefObject } from "react";
import { CircleCheck, CircleAlert } from "../icons/index.js";
import { useAppTranslation } from "../../i18n/provider.js";
import type { ClipboardWriteState } from "../shared/clipboard.js";
import styles from "./copy.module.css";
import { usePortalContainer } from "../primitives/portal.js";

const hosts = new WeakMap<Element, { node: HTMLDivElement; users: number }>();

/** Local acknowledgements share a stack within their dialog/document, never an OS notification. */
export function CopyToast({ state, anchor, successMessage }: { readonly state: ClipboardWriteState; readonly anchor: RefObject<HTMLButtonElement | null>; readonly successMessage?: string | false }) {
  const { t } = useAppTranslation("common");
  const [notice, setNotice] = useState<{ failed: boolean; leaving: boolean }>();
  const [home, setHome] = useState<HTMLDivElement>();
  const portalContainer = usePortalContainer();
  const visible = notice !== undefined;
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  useLayoutEffect(() => {
    if (!visible) return;
    const parent = anchor.current?.closest("dialog[open]") ?? portalContainer ?? document.body;
    let entry = hosts.get(parent);
    if (!entry) {
      const node = document.createElement("div"); node.className = styles.host;
      parent.append(node); entry = { node, users: 0 }; hosts.set(parent, entry);
    }
    entry.users += 1; setHome(entry.node);
    return () => {
      if (--entry.users === 0) { entry.node.remove(); hosts.delete(parent); }
    };
  }, [anchor, portalContainer, visible]);
  useEffect(() => {
    if (state === "idle") return;
    if (timer.current !== undefined) clearTimeout(timer.current);
    if (state === "pending" || (state === "succeeded" && successMessage === false)) { setNotice(undefined); return; }
    setNotice({ failed: state === "failed", leaving: false });
    timer.current = setTimeout(() => {
      setNotice(current => current ? { ...current, leaving: true } : undefined);
      timer.current = setTimeout(() => { timer.current = undefined; setNotice(undefined); }, 160);
    }, 2200);
  }, [state, successMessage]);
  useEffect(() => () => { if (timer.current !== undefined) clearTimeout(timer.current); }, []);
  if (!notice || !home) return null;
  return createPortal(<div data-ui-copy-toast role={notice.failed ? "alert" : "status"} aria-atomic="true">
    <div className={styles.toast} data-leaving={notice.leaving || undefined} data-failed={notice.failed || undefined}>
      {notice.failed ? <CircleAlert size={16} aria-hidden="true"/> : <CircleCheck size={16} aria-hidden="true"/>}
      <span>{notice.failed ? t("copyFailed") : successMessage || t("copied")}</span>
    </div>
  </div>, home);
}
