// @vitest-environment happy-dom

import { act, useState, type ReactNode } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vite-plus/test";
import { ConfirmDialog } from "../src/ui/primitives/confirm-dialog.js";
import { Menu, MenuContent, MenuRadioGroup, MenuRadioItem, MenuTrigger } from "../src/ui/primitives/menu.js";

const roots: Root[] = [];
beforeEach(() => vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true));

afterEach(async () => {
  await act(async () => {
    while (roots.length > 0) roots.pop()?.unmount();
  });
  document.body.replaceChildren();
  vi.unstubAllGlobals();
});

describe("ConfirmDialog", () => {
  it("returns focus to the external opener after cancellation", async () => {
    function Host(): ReactNode {
      const [open, setOpen] = useState(false);
      return <><button data-opener onClick={() => setOpen(true)}>Open</button>
        <ConfirmDialog open={open} title="Remove?" description="Sure?" confirmLabel="Remove"
          onConfirm={() => undefined} onCancel={() => setOpen(false)} /></>;
    }
    await render(<Host />);
    const opener = document.querySelector<HTMLButtonElement>("[data-opener]")!;
    await act(async () => { opener.focus(); opener.click(); });
    await vi.waitFor(() => expect(document.activeElement?.textContent).toBe("Cancel"));
    await act(async () => { (document.activeElement as HTMLButtonElement).click(); });
    await vi.waitFor(() => expect(document.activeElement).toBe(opener));
  });

  it("starts on Cancel, cancels on Escape and confirms exactly once", async () => {
    const confirmed = vi.fn();
    const cancelled = vi.fn();
    await render(
      <ConfirmDialog
        open
        title="Remove server?"
        description="Its tools stop being available."
        confirmLabel="Remove server"
        qa="test-remove"
        onConfirm={confirmed}
        onCancel={cancelled}
      />,
    );

    const dialog = document.querySelector('[role="alertdialog"]');
    expect(dialog?.textContent).toContain("Remove server?");
    await vi.waitFor(() => expect(document.activeElement?.textContent).toBe("Cancel"));

    await act(async () => {
      document.activeElement?.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
    });
    expect(cancelled).toHaveBeenCalledTimes(1);
    expect(confirmed).not.toHaveBeenCalled();

    await act(async () => {
      document.querySelector<HTMLButtonElement>('[data-ui-confirm-action="test-remove"]')?.click();
    });
    expect(confirmed).toHaveBeenCalledTimes(1);
    expect(cancelled).toHaveBeenCalledTimes(1);
  });

  it("disables both actions while the confirmed work is running", async () => {
    const cancelled = vi.fn();
    await render(
      <ConfirmDialog
        open
        title="Remove?"
        description="Working."
        confirmLabel="Remove"
        busy
        onConfirm={() => undefined}
        onCancel={cancelled}
      />,
    );
    const buttons = [...document.querySelectorAll<HTMLButtonElement>('[role="alertdialog"] button')];
    expect(buttons).toHaveLength(2);
    expect(buttons.every((button) => button.disabled)).toBe(true);
    await act(async () => {
      document.querySelector('[role="alertdialog"]')?.dispatchEvent(
        new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true }),
      );
    });
    expect(cancelled).not.toHaveBeenCalled();
  });

  it("closes from the owner state after cancel", async () => {
    function Host(): ReactNode {
      const [open, setOpen] = useState(true);
      return (
        <ConfirmDialog
          open={open}
          title="Remove?"
          description="Sure?"
          confirmLabel="Remove"
          onConfirm={() => undefined}
          onCancel={() => setOpen(false)}
        />
      );
    }
    await render(<Host />);
    await act(async () => {
      [...document.querySelectorAll<HTMLButtonElement>('[role="alertdialog"] button')][0]?.click();
    });
    expect(document.querySelector('[role="alertdialog"]')).toBeNull();
  });
});

async function render(node: ReactNode): Promise<void> {
  const host = document.createElement("div");
  document.body.append(host);
  const root = createRoot(host);
  roots.push(root);
  await act(async () => root.render(node));
}

it("dismisses a single-choice menu after selection and restores its trigger", async () => {
  const select = vi.fn();
  function Host() {
    const [value, setValue] = useState("local");
    return <Menu><MenuTrigger><button data-menu-opener>Location</button></MenuTrigger>
      <MenuContent label="Locations"><MenuRadioGroup value={value} onValueChange={next => { select(next); setValue(next); }}>
        <MenuRadioItem value="local" title="Local"/><MenuRadioItem value="remote" title="Remote"/>
      </MenuRadioGroup></MenuContent></Menu>;
  }
  await render(<Host/>);
  const trigger = document.querySelector<HTMLButtonElement>("[data-menu-opener]")!;
  await act(async () => { trigger.focus(); trigger.click(); });
  await vi.waitFor(() => expect(trigger.getAttribute("aria-expanded")).toBe("true"));
  const remote = [...document.querySelectorAll<HTMLElement>('[role="menuitemradio"]')].find(node => node.textContent === "Remote")!;
  await act(async () => remote.click());
  expect(select).toHaveBeenCalledExactlyOnceWith("remote");
  await vi.waitFor(() => expect(trigger.getAttribute("aria-expanded")).toBe("false"));
  await vi.waitFor(() => expect(document.activeElement).toBe(trigger));
});
