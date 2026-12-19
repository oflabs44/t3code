import type {
  KeybindingShortcut,
  KeybindingShortcutStep,
  ResolvedKeybindingsConfig,
} from "@t3tools/contracts";
import {
  createKeybindingShortcutMatcher,
  isMacPlatform,
  normalizeEventKey,
  sameShortcutStep,
} from "@t3tools/shared/keybindings";
import { getKeyboardLayoutMap } from "@t3tools/shared/keyboardLayout";

const SECOND_KEY_TIMEOUT_MS = 1500;
const MODIFIER_KEYS: ReadonlySet<string> = new Set([
  "Alt",
  "AltGraph",
  "CapsLock",
  "Control",
  "Fn",
  "Meta",
  "OS",
  "Shift",
]);

const NO_COMMAND_HINT_MS = 1200;

/**
 * Two-step shortcuts ("ctrl+b n"), per window. The first step only starts the wait; the second
 * key is re-dispatched on the window as a clone while `dispatching-second-key` holds, so
 * `resolveShortcutCommand` and the `is*Shortcut` helpers resolve it only against the two-step
 * rules of that prefix. `no-command` shows briefly that a complete shortcut ran nothing here.
 */
export type KeybindingChordState =
  | { readonly kind: "idle" }
  | {
      readonly kind: "awaiting-second-key";
      readonly view: Window;
      readonly prefix: KeybindingShortcutStep;
      readonly timeout: ReturnType<typeof setTimeout>;
    }
  | {
      readonly kind: "dispatching-second-key";
      readonly view: Window;
      readonly prefix: KeybindingShortcutStep;
    }
  | {
      readonly kind: "no-command";
      readonly view: Window;
      readonly shortcut: KeybindingShortcut;
      readonly timeout: ReturnType<typeof setTimeout>;
    };

const IDLE: KeybindingChordState = { kind: "idle" };
let state: KeybindingChordState = IDLE;
const subscribers = new Set<() => void>();

function transition(next: KeybindingChordState): void {
  if (state.kind === "awaiting-second-key" || state.kind === "no-command") {
    clearTimeout(state.timeout);
  }
  state = next;
  for (const subscriber of subscribers) subscriber();
}

export function getKeybindingChordState(): KeybindingChordState {
  return state;
}

export function subscribeKeybindingChordState(subscriber: () => void): () => void {
  subscribers.add(subscriber);
  return () => subscribers.delete(subscriber);
}

export function activeChordPrefix(): KeybindingShortcutStep | null {
  return state.kind === "dispatching-second-key" ? state.prefix : null;
}

const prefixesCache = new WeakMap<ResolvedKeybindingsConfig, readonly KeybindingShortcutStep[]>();

export function chordPrefixes(
  keybindings: ResolvedKeybindingsConfig,
): readonly KeybindingShortcutStep[] {
  const cached = prefixesCache.get(keybindings);
  if (cached) return cached;
  const prefixes: KeybindingShortcutStep[] = [];
  for (const { shortcut } of keybindings) {
    const { prefix } = shortcut;
    if (prefix && !prefixes.some((step) => sameShortcutStep(step, prefix))) prefixes.push(prefix);
  }
  prefixesCache.set(keybindings, prefixes);
  return prefixes;
}

function pressedStepKey(step: KeybindingShortcutStep, platform: string): string {
  const mac = isMacPlatform(platform);
  const meta = step.metaKey || (step.modKey && mac);
  const ctrl = step.ctrlKey || (step.modKey && !mac);
  return `${step.key}|${meta}|${ctrl}|${step.shiftKey}|${step.altKey}`;
}

/** Whether a rule's prefix is the pressed one; `mod+b` and `ctrl+b` are one prefix off macOS. */
export function isPressedPrefix(
  prefix: KeybindingShortcutStep | undefined,
  pressed: KeybindingShortcutStep,
  platform: string,
): boolean {
  return (
    prefix !== undefined && pressedStepKey(prefix, platform) === pressedStepKey(pressed, platform)
  );
}

export function shortcutFinalStep(shortcut: KeybindingShortcut): KeybindingShortcutStep {
  const { prefix: _, ...step } = shortcut;
  return step;
}

function eventMatcher(event: KeyboardEvent) {
  return createKeybindingShortcutMatcher(event, navigator.platform, getKeyboardLayoutMap());
}

function matchingChordPrefix(
  event: KeyboardEvent,
  keybindings: ResolvedKeybindingsConfig,
): KeybindingShortcutStep | null {
  const prefixes = chordPrefixes(keybindings);
  if (prefixes.length === 0) return null;
  const matcher = eventMatcher(event);
  return prefixes.find((prefix) => matcher.matches(prefix)) ?? null;
}

function completedChord(
  event: KeyboardEvent,
  keybindings: ResolvedKeybindingsConfig,
  prefix: KeybindingShortcutStep,
): KeybindingShortcut | null {
  const matcher = eventMatcher(event);
  return (
    keybindings.find(
      ({ shortcut }) =>
        isPressedPrefix(shortcut.prefix, prefix, navigator.platform) &&
        matcher.matches(shortcutFinalStep(shortcut)),
    )?.shortcut ?? null
  );
}

function consume(event: KeyboardEvent): void {
  event.preventDefault();
  event.stopImmediatePropagation();
}

// A clone is untrusted, so the browser types nothing for it. It goes to the window, not the
// focused element, so editors, menus and the terminal never act on it; only window listeners do.
function dispatchClone(event: KeyboardEvent, view: Window): KeyboardEvent {
  const clone = new (view as Window & typeof globalThis).KeyboardEvent("keydown", {
    key: event.key,
    code: event.code,
    location: event.location,
    repeat: event.repeat,
    ctrlKey: event.ctrlKey,
    shiftKey: event.shiftKey,
    altKey: event.altKey,
    metaKey: event.metaKey,
    modifierAltGraph: event.getModifierState("AltGraph"),
    bubbles: true,
    cancelable: true,
    view,
  });
  view.dispatchEvent(clone);
  return clone;
}

/**
 * Window capture-phase keydown handler. It runs before focused widgets such as the terminal,
 * so they never see the real keys of a two-step shortcut.
 */
export function handleChordKeyDown(
  event: KeyboardEvent,
  view: Window,
  keybindings: ResolvedKeybindingsConfig,
): void {
  if (state.kind === "dispatching-second-key") return;
  if (event.isComposing || event.keyCode === 229 || MODIFIER_KEYS.has(event.key)) return;
  if (state.kind === "awaiting-second-key" && state.view !== view) transition(IDLE);
  if (state.kind !== "awaiting-second-key") {
    const prefix = matchingChordPrefix(event, keybindings);
    if (!prefix) return;
    consume(event);
    transition({
      kind: "awaiting-second-key",
      view,
      prefix,
      timeout: setTimeout(() => transition(IDLE), SECOND_KEY_TIMEOUT_MS),
    });
    return;
  }
  const { prefix } = state;
  consume(event);
  // Holding the prefix key repeats it; the wait goes on.
  if (event.repeat && eventMatcher(event).matches(prefix)) return;
  const shortcut =
    normalizeEventKey(event.key) === "escape" ? null : completedChord(event, keybindings, prefix);
  if (!shortcut) {
    transition(IDLE);
    return;
  }
  transition({ kind: "dispatching-second-key", view, prefix });
  let handled = true;
  try {
    handled = dispatchClone(event, view).defaultPrevented;
  } finally {
    transition(
      handled
        ? IDLE
        : {
            kind: "no-command",
            view,
            shortcut,
            timeout: setTimeout(() => transition(IDLE), NO_COMMAND_HINT_MS),
          },
    );
  }
}
