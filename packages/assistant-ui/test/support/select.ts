import { act } from "react";

export async function chooseOption(trigger: HTMLButtonElement, value: string): Promise<void> {
  await act(async () => {
    trigger.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowDown", bubbles: true }));
  });
  const item = [...document.querySelectorAll<HTMLElement>('[role="option"][data-ui-select-option]')]
    .find((candidate) => candidate.getAttribute("data-ui-select-option") === value && candidate.closest("[hidden]") === null);
  if (item === undefined) throw new Error(`Missing visible option: ${value}`);
  await act(async () => {
    if (trigger.getAttribute("aria-haspopup") === "dialog" && document.querySelector('[data-ui-model-search]')) item.click();
    else {
      item.dispatchEvent(new PointerEvent("pointerdown", { pointerType: "mouse", button: 0, bubbles: true }));
      item.click();
    }
  });
}
