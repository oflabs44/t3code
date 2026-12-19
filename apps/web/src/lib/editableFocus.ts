import { isElementOfAnyWindow } from "./ownerWindow";

const EDITABLE_SELECTOR = [
  "input",
  "textarea",
  "select",
  '[contenteditable=""]',
  '[contenteditable="true"]',
  '[contenteditable="plaintext-only"]',
  '[role="textbox"]',
].join(",");

/** Includes focused descendants of open shadow roots, whose key events target the host. */
export function isEditableFocused(target: EventTarget | null = document.activeElement): boolean {
  // A key sent to the window, such as the second key of a two-step shortcut, reads the focus.
  const focused =
    target !== null && "document" in target ? (target as Window).document.activeElement : target;
  let element = isElementOfAnyWindow(focused) ? focused : null;
  while (element?.shadowRoot?.activeElement) element = element.shadowRoot.activeElement;
  return element !== null && element.closest(EDITABLE_SELECTOR) !== null;
}
