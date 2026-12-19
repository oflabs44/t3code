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

/**
 * Two-step shortcuts ("ctrl+b n"). The first step only starts the wait; the second key is
 * re-dispatched as a clone while `dispatching-second-key` holds, so every existing matcher
 * resolves it against the two-step rules of that prefix and nothing else.
 */
export type KeybindingChordState =
  | { readonly kind: "idle" }
  | {
      readonly kind: "awaiting-second-key";
      readonly prefix: KeybindingShortcutStep;
      readonly timeout: ReturnType<typeof setTimeout>;
    }
  | { readonly kind: "dispatching-second-key"; readonly prefix: KeybindingShortcutStep };

const IDLE: KeybindingChordState = { kind: "idle" };
let state: KeybindingChordState = IDLE;
const subscribers = new Set<() => void>();

function transition(next: KeybindingChordState): void {
  if (state.kind === "awaiting-second-key") clearTimeout(state.timeout);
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

/** The prefix whose second key is being dispatched now, or null outside that dispatch. */
export function activeChordPrefix(): KeybindingShortcutStep | null {
  return state.kind === "dispatching-second-key" ? state.prefix : null;
}

const prefixesCache = new WeakMap<ResolvedKeybindingsConfig, readonly KeybindingShortcutStep[]>();

export function chordPrefixes(
  keybindings: ResolvedKeybindingsConfig,
): readonly KeybindingShortcutStep[] {
  let prefixes = prefixesCache.get(keybindings);
  if (prefixes) return prefixes;
  const found: KeybindingShortcutStep[] = [];
  for (const { shortcut } of keybindings) {
    const { prefix } = shortcut;
    if (prefix && !found.some((step) => sameShortcutStep(step, prefix))) found.push(prefix);
  }
  prefixes = found;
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

/** The step of a two-step shortcut that this event completes, ignoring its prefix. */
export function shortcutFinalStep(shortcut: KeybindingShortcut): KeybindingShortcutStep {
  const { prefix: _, ...step } = shortcut;
  return step;
}

function matchingChordPrefix(
  event: KeyboardEvent,
  keybindings: ResolvedKeybindingsConfig,
): KeybindingShortcutStep | null {
  const prefixes = chordPrefixes(keybindings);
  if (prefixes.length === 0) return null;
  const matcher = createKeybindingShortcutMatcher(
    event,
    navigator.platform,
    getKeyboardLayoutMap(),
  );
  return prefixes.find((prefix) => matcher.matches(prefix)) ?? null;
}

function completesChord(
  event: KeyboardEvent,
  keybindings: ResolvedKeybindingsConfig,
  prefix: KeybindingShortcutStep,
): boolean {
  const matcher = createKeybindingShortcutMatcher(
    event,
    navigator.platform,
    getKeyboardLayoutMap(),
  );
  return keybindings.some(
    ({ shortcut }) =>
      isPressedPrefix(shortcut.prefix, prefix, navigator.platform) &&
      matcher.matches(shortcutFinalStep(shortcut)),
  );
}

function consume(event: KeyboardEvent): void {
  event.preventDefault();
  event.stopImmediatePropagation();
}

// A clone is untrusted, so the browser types nothing for it; handlers still see the same key.
function cloneKeyDown(event: KeyboardEvent): KeyboardEvent {
  const view = (event.view ?? window) as Window & typeof globalThis;
  return new view.KeyboardEvent("keydown", {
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
    composed: true,
    view: event.view,
  });
}

/**
 * Window capture-phase keydown handler. It runs before focused widgets such as the terminal,
 * so both steps are taken before xterm or an input sees them.
 */
export function handleChordKeyDown(
  event: KeyboardEvent,
  keybindings: ResolvedKeybindingsConfig,
): void {
  if (state.kind === "dispatching-second-key") return;
  if (event.isComposing || event.keyCode === 229 || MODIFIER_KEYS.has(event.key)) return;
  if (state.kind === "idle") {
    const prefix = matchingChordPrefix(event, keybindings);
    if (!prefix) return;
    consume(event);
    transition({
      kind: "awaiting-second-key",
      prefix,
      timeout: setTimeout(() => transition(IDLE), SECOND_KEY_TIMEOUT_MS),
    });
    return;
  }
  const { prefix } = state;
  consume(event);
  if (normalizeEventKey(event.key) === "escape" || !completesChord(event, keybindings, prefix)) {
    transition(IDLE);
    return;
  }
  transition({ kind: "dispatching-second-key", prefix });
  try {
    (event.target ?? event.view ?? window).dispatchEvent(cloneKeyDown(event));
  } finally {
    transition(IDLE);
  }
}
