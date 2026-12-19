import { useGT } from "gt-react";
import { useSyncExternalStore } from "react";

import { formatShortcutLabel } from "../keybindings";
import { getKeybindingChordState, subscribeKeybindingChordState } from "../keybindingChords";

/** Shows the pressed first step of a two-step shortcut while the second key is awaited. */
export function KeybindingChordHint() {
  const gt = useGT();
  const state = useSyncExternalStore(subscribeKeybindingChordState, getKeybindingChordState);
  if (state.kind !== "awaiting-second-key") return null;
  const shortcut = formatShortcutLabel(state.prefix);
  return (
    <div
      role="status"
      className="pointer-events-none fixed bottom-3 left-1/2 z-50 -translate-x-1/2 rounded-md border bg-popover px-2 py-1 text-muted-foreground text-xs shadow-sm"
    >
      {gt`${{ shortcut }} … press the next key`}
    </div>
  );
}
