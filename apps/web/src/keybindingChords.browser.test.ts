import type { KeybindingCommand } from "@t3tools/contracts";
import { compileResolvedKeybindingsConfig } from "@t3tools/shared/keybindings";
import { describe, expect, it, vi } from "vite-plus/test";
import { userEvent } from "vite-plus/test/browser";

import { fakeTimers } from "../test/render";
import { getKeybindingChordState, handleChordKeyDown } from "./keybindingChords";
import { resolveShortcutCommand } from "./keybindings";

const keybindings = compileResolvedKeybindingsConfig([
  { key: "ctrl+b", command: "sidebar.toggle" },
  { key: "ctrl+b n", command: "chat.new" },
  { key: "ctrl+b ctrl+n", command: "chat.newLocal" },
  { key: "ctrl+b t", command: "chat.newWithoutProject", when: "false" },
]);

// The app installs the chord handler in the capture phase and resolves commands as keys bubble.
function listen(stack: DisposableStack) {
  const commands: KeybindingCommand[] = [];
  const capture = (event: KeyboardEvent) => handleChordKeyDown(event, window, keybindings);
  const bubble = (event: KeyboardEvent) => {
    const command = resolveShortcutCommand(event, keybindings);
    if (!command) return;
    event.preventDefault();
    commands.push(command);
  };
  window.addEventListener("keydown", capture, true);
  window.addEventListener("keydown", bubble);
  stack.defer(() => {
    window.removeEventListener("keydown", capture, true);
    window.removeEventListener("keydown", bubble);
  });
  return commands;
}

// Stands in for the terminal or an editor: a focused widget with its own key handler.
function focusedWidget(stack: DisposableStack) {
  const textarea = document.createElement("textarea");
  const seen: string[] = [];
  textarea.addEventListener("keydown", (event) => {
    // A modifier alone starts nothing, so it reaches the widget as usual.
    if (event.key !== "Control") seen.push(event.key);
  });
  document.body.append(textarea);
  stack.defer(() => textarea.remove());
  return { textarea, seen };
}

function press(init: KeyboardEventInit) {
  const event = new KeyboardEvent("keydown", { ...init, bubbles: true, cancelable: true });
  window.dispatchEvent(event);
  return event;
}

describe("two-step shortcuts", () => {
  it("run the command, shadow the prefix's one-step rule, and keep both keys from the focused widget", async () => {
    using _platform = vi.spyOn(navigator, "platform", "get").mockReturnValue("Linux");
    using stack = new DisposableStack();
    const commands = listen(stack);
    const { textarea, seen } = focusedWidget(stack);

    await userEvent.click(textarea);
    await userEvent.keyboard("{Control>}b{/Control}n");
    await userEvent.keyboard("{Control>}b{/Control}{Control>}n{/Control}");

    expect(commands).toEqual(["chat.new", "chat.newLocal"]);
    expect(textarea.value).toBe("");
    expect(seen).toEqual([]);
    expect(getKeybindingChordState().kind).toBe("idle");
  });

  it("end the wait on Escape or an unbound key, consuming that key", async () => {
    using _platform = vi.spyOn(navigator, "platform", "get").mockReturnValue("Linux");
    using stack = new DisposableStack();
    const commands = listen(stack);
    const { textarea } = focusedWidget(stack);

    await userEvent.click(textarea);
    await userEvent.keyboard("{Control>}b{/Control}x");
    await userEvent.keyboard("{Control>}b{/Control}{Escape}n");

    expect(commands).toEqual([]);
    expect(textarea.value).toBe("n");
  });

  it("keep waiting while the prefix key is held, and stop after a timeout", () => {
    using _platform = vi.spyOn(navigator, "platform", "get").mockReturnValue("Linux");
    using stack = new DisposableStack();
    using _timers = fakeTimers();
    const commands = listen(stack);

    expect(press({ key: "b", ctrlKey: true }).defaultPrevented).toBe(true);
    expect(press({ key: "b", ctrlKey: true, repeat: true }).defaultPrevented).toBe(true);
    press({ key: "n" });
    expect(commands).toEqual(["chat.new"]);

    press({ key: "b", ctrlKey: true });
    expect(getKeybindingChordState().kind).toBe("awaiting-second-key");
    vi.advanceTimersByTime(1500);
    expect(getKeybindingChordState().kind).toBe("idle");
    press({ key: "n" });
    expect(commands).toEqual(["chat.new"]);
  });

  it("show that a complete shortcut runs nothing here", () => {
    using _platform = vi.spyOn(navigator, "platform", "get").mockReturnValue("Linux");
    using stack = new DisposableStack();
    using _timers = fakeTimers();
    const commands = listen(stack);

    press({ key: "b", ctrlKey: true });
    press({ key: "t" });

    expect(commands).toEqual([]);
    expect(getKeybindingChordState().kind).toBe("no-command");
    vi.advanceTimersByTime(1200);
    expect(getKeybindingChordState().kind).toBe("idle");
  });
});
