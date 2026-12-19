import { useGT } from "gt-react";
import { useSyncExternalStore } from "react";

import { formatShortcutLabel } from "../keybindings";
import { getKeybindingChordState, subscribeKeybindingChordState } from "../keybindingChords";
import { useOwnerWindow } from "../lib/ownerWindow";

export function KeybindingChordHint() {
  const gt = useGT();
  const view = useOwnerWindow();
  const state = useSyncExternalStore(subscribeKeybindingChordState, getKeybindingChordState);
  if (state.kind === "idle" || state.kind === "dispatching-second-key" || state.view !== view) {
    return null;
  }
  return (
    <div
      role="status"
      className="pointer-events-none fixed bottom-3 left-1/2 z-50 -translate-x-1/2 rounded-md border bg-popover px-2 py-1 text-muted-foreground text-xs shadow-sm"
    >
      {state.kind === "awaiting-second-key"
        ? gt`${{ shortcut: formatShortcutLabel(state.prefix) }} … press the next key`
        : gt`${{ shortcut: formatShortcutLabel(state.shortcut) }} does nothing here`}
    </div>
  );
}
