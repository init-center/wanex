import { useLayoutEffect, useRef, useState } from "react";
import type { Snapshot } from "../../application/model.js";
import type { Client } from "../../client/contracts.js";

type Attachment = Snapshot["view"]["conversationAttachments"][number];
type Row = { readonly attachment: Attachment; readonly exiting: boolean };

/** Only an acknowledged snapshot removes a draft attachment. Keep its inert
 * presentation for the short exit, never across a session or Client change. */
export function useAttachmentMotion(attachments: readonly Attachment[], sessionId: string | undefined, client: Client) {
  const [list, setList] = useState(() => ({ attachments, sessionId, client, rows: attachments.map(attachment => ({ attachment, exiting: false })) as readonly Row[] }));
  if (list.attachments !== attachments || list.sessionId !== sessionId || list.client !== client) {
    const rows: Row[] = attachments.map(attachment => ({ attachment, exiting: false }));
    if (list.sessionId === sessionId && list.client === client) {
      const ids = new Set(attachments.map(attachment => attachment.resourceId));
      for (const [index, row] of list.rows.entries()) if (!ids.has(row.attachment.resourceId)) rows.splice(index, 0, { ...row, exiting: true });
    }
    setList({ attachments, sessionId, client, rows });
  }
  const root = useRef<HTMLOListElement>(null);
  const exits = useRef(new Map<HTMLElement, Animation>());
  const focusOwner = useRef<HTMLButtonElement | null>(null);
  const finish = () => setList(current => current.rows.some(row => row.exiting) ? { ...current, rows: current.rows.filter(row => !row.exiting) } : current);
  useLayoutEffect(() => {
    const container = root.current;
    if (!container) return;
    const nodes = [...container.querySelectorAll<HTMLElement>('[data-ui-attachment-exiting]')];
    for (const [node, animation] of exits.current) if (!nodes.includes(node)) { animation.cancel(); exits.current.delete(node); }
    const owner = focusOwner.current;
    if (owner && nodes.some(node => node.contains(owner))) {
      if (document.activeElement === owner || document.activeElement === document.body) {
        const next = container.querySelector<HTMLButtonElement>('[data-ui-attachment]:not([data-ui-attachment-exiting]) button:not(:disabled)')
          ?? container.closest('[data-ui-composer-surface]')?.querySelector<HTMLTextAreaElement>('textarea');
        next?.focus({ preventScroll: true });
      }
      focusOwner.current = null;
    }
    const reduced = document.hidden || window.matchMedia?.('(prefers-reduced-motion: reduce)').matches || container.closest('[data-motion="reduce"]') !== null;
    if (reduced || typeof container.animate !== 'function') {
      for (const animation of exits.current.values()) animation.cancel();
      exits.current.clear(); finish(); return;
    }
    const time = getComputedStyle(container).getPropertyValue('--dur-fast').trim();
    const duration = Number.parseFloat(time) * (time.endsWith('ms') ? 1 : 1000);
    for (const node of nodes) {
      if (exits.current.has(node)) continue;
      const animation = node.animate([{ scale: 1, opacity: 1 }, { scale: .6, opacity: 0 }], { duration: Number.isFinite(duration) ? duration : 140, easing: 'linear' });
      exits.current.set(node, animation);
      const id = node.dataset.uiAttachment!;
      void animation.finished.then(() => {
        exits.current.delete(node);
        setList(current => current.sessionId === sessionId && current.client === client ? { ...current, rows: current.rows.filter(row => row.attachment.resourceId !== id || !row.exiting) } : current);
      }, () => {});
    }
  }, [list, sessionId, client]);
  useLayoutEffect(() => {
    const media = window.matchMedia?.('(prefers-reduced-motion: reduce)');
    const stop = () => { for (const animation of exits.current.values()) animation.cancel(); exits.current.clear(); finish(); };
    const visibility = () => { if (document.hidden) stop(); };
    const reduce = () => { if (media?.matches) stop(); };
    const relinquishFocus = (event: Event) => {
      if (event.target instanceof Node && !focusOwner.current?.contains(event.target)) focusOwner.current = null;
    };
    const shell = root.current?.closest('[data-motion]');
    const observer = new MutationObserver(() => { if (shell?.getAttribute('data-motion') === 'reduce') stop(); });
    if (shell) observer.observe(shell, { attributes: true, attributeFilter: ['data-motion'] });
    document.addEventListener('visibilitychange', visibility); media?.addEventListener('change', reduce);
    document.addEventListener('pointerdown', relinquishFocus); document.addEventListener('focusin', relinquishFocus);
    return () => { observer.disconnect(); document.removeEventListener('visibilitychange', visibility); media?.removeEventListener('change', reduce); document.removeEventListener('pointerdown', relinquishFocus); document.removeEventListener('focusin', relinquishFocus); for (const animation of exits.current.values()) animation.cancel(); exits.current.clear(); focusOwner.current = null; };
  }, [list.rows.length > 0, sessionId, client]);
  return { rows: list.rows, root, focusOwner };
}
