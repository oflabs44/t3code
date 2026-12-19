import type { KeybindingCommand } from "@t3tools/contracts";
import { compileResolvedKeybindingsConfig } from "@t3tools/shared/keybindings";
import { describe, expect, it, vi } from "vite-plus/test";
import { userEvent } from "vite-plus/test/browser";

import { fakeTimers } from "../test/render";
import { activeChordPrefix, getKeybindingChordState, handleChordKeyDown } from "./keybindingChords";
import { resolveShortcutCommand } from "./keybindings";

const keybindings = compileResolvedKeybindingsConfig([
  { key: "ctrl+b", command: "sidebar.toggle" },
  { key: "ctrl+b n", command: "chat.new" },
]);

// The app installs the chord handler in the capture phase and resolves commands as keys bubble.
function listen(stack: DisposableStack) {
  const commands: KeybindingCommand[] = [];
  const capture = (event: KeyboardEvent) => handleChordKeyDown(event, keybindings);
  const bubble = (event: KeyboardEvent) => {
    const command = resolveShortcutCommand(event, keybindings);
    if (command) commands.push(command);
  };
  window.addEventListener("keydown", capture, true);
  window.addEventListener("keydown", bubble);
  stack.defer(() => {
    window.removeEventListener("keydown", capture, true);
    window.removeEventListener("keydown", bubble);
  });
  return commands;
}

function focusedTerminalStandIn(stack: DisposableStack) {
  const textarea = document.createElement("textarea");
  const seen: Array<{ key: string; isTrusted: boolean; chordActive: boolean }> = [];
  textarea.addEventListener("keydown", (event) => {
    // A modifier alone starts nothing, so it reaches the widget as usual.
    if (event.key === "Control") return;
    seen.push({ key: event.key, isTrusted: event.isTrusted, chordActive: !!activeChordPrefix() });
  });
  document.body.append(textarea);
  stack.defer(() => textarea.remove());
  return { textarea, seen };
}

describe("two-step shortcuts", () => {
  it("run the command, shadow the prefix's one-step rule, and type neither key", async () => {
    using _platform = vi.spyOn(navigator, "platform", "get").mockReturnValue("Linux");
    using stack = new DisposableStack();
    const commands = listen(stack);
    const { textarea, seen } = focusedTerminalStandIn(stack);

    await userEvent.click(textarea);
    await userEvent.keyboard("{Control>}b{/Control}n");

    expect(commands).toEqual(["chat.new"]);
    expect(textarea.value).toBe("");
    // Like xterm, the focused widget never sees a real key; only the clone the app resolves.
    expect(seen).toEqual([{ key: "n", isTrusted: false, chordActive: true }]);
    expect(getKeybindingChordState().kind).toBe("idle");
  });

  it("end the wait on Escape or an unbound key, consuming that key", async () => {
    using _platform = vi.spyOn(navigator, "platform", "get").mockReturnValue("Linux");
    using stack = new DisposableStack();
    const commands = listen(stack);
    const { textarea } = focusedTerminalStandIn(stack);

    await userEvent.click(textarea);
    await userEvent.keyboard("{Control>}b{/Control}x");
    await userEvent.keyboard("{Control>}b{/Control}{Escape}n");

    expect(commands).toEqual([]);
    expect(textarea.value).toBe("n");
  });

  it("end the wait after a timeout", () => {
    using _platform = vi.spyOn(navigator, "platform", "get").mockReturnValue("Linux");
    using stack = new DisposableStack();
    using _timers = fakeTimers();
    const commands = listen(stack);

    const prefix = new KeyboardEvent("keydown", { key: "b", ctrlKey: true, cancelable: true });
    window.dispatchEvent(prefix);
    expect(prefix.defaultPrevented).toBe(true);
    expect(getKeybindingChordState().kind).toBe("awaiting-second-key");
    vi.advanceTimersByTime(1500);
    expect(getKeybindingChordState().kind).toBe("idle");

    window.dispatchEvent(new KeyboardEvent("keydown", { key: "n", cancelable: true }));
    expect(commands).toEqual([]);
  });
});
