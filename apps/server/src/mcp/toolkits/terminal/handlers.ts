import * as NodeUtil from "node:util";

import {
  OrchestratorMcpFailure,
  type TerminalSessionSnapshot,
  type TerminalSummary,
} from "@t3tools/contracts";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Random from "effect/Random";

import * as ThreadManagementService from "../../../orchestration-v2/ThreadManagementService.ts";
import { threadWorkspaceRoot } from "../../../project/threadWorkspaceRoot.ts";
import * as TerminalManager from "../../../terminal/Manager.ts";
import * as McpInvocationContext from "../../McpInvocationContext.ts";
import * as McpToolAccess from "../../McpToolAccess.ts";
import { assertFullAccess, loadCaller } from "../../threadAccess.ts";
import { AGENT_TERMINAL_PREFIX, TERMINAL_READ_DEFAULT_CHARS, TerminalToolkit } from "./tools.ts";

const KEYS = {
  ctrl_c: "\x03",
  ctrl_d: "\x04",
  ctrl_z: "\x1a",
  ctrl_l: "\x0c",
  escape: "\x1b",
  tab: "\t",
  up: "\x1b[A",
  down: "\x1b[B",
  right: "\x1b[C",
  left: "\x1b[D",
} as const;

const failure = (code: OrchestratorMcpFailure["code"], message: string) =>
  new OrchestratorMcpFailure({ code, message });

// Typing runs commands with no approval prompt, so only threads whose own commands run
// unasked may type: the same rule other tools apply to work that runs as the user.
const FULL_ACCESS_REQUIRED =
  "Terminal input runs commands without approval, so it needs a full-access thread that is not in plan mode.";

const callerThreadId = Effect.flatMap(McpInvocationContext.McpInvocationContext, (scope) =>
  McpInvocationContext.requireThreadScope(scope, "Terminal tools"),
).pipe(Effect.map((scope) => scope.thread.threadId));

const requireFullAccess = Effect.flatMap(loadCaller(), (caller) =>
  assertFullAccess(caller, FULL_ACCESS_REQUIRED),
);

// Rechecked after the manager's lock wait: the user may lower the thread's mode meanwhile.
const stillFullAccess = Effect.isSuccess(requireFullAccess);

const threadTerminals = (threadId: string) =>
  TerminalManager.TerminalManager.pipe(
    Effect.flatMap((manager) => manager.listMetadata),
    Effect.map((all) => all.filter((terminal) => terminal.threadId === threadId)),
  );

const info = (terminal: TerminalSummary) => ({
  terminalId: terminal.terminalId,
  label: terminal.label,
  cwd: terminal.cwd,
  status: terminal.status,
  running: terminal.hasRunningSubprocess,
  exitCode: terminal.exitCode,
  openedByAgent: terminal.terminalId.startsWith(AGENT_TERMINAL_PREFIX),
});

const requireTerminal = Effect.fn("TerminalToolkit.requireTerminal")(function* (
  threadId: string,
  terminalId: string,
) {
  const terminal = (yield* threadTerminals(threadId)).find(
    (candidate) => candidate.terminalId === terminalId,
  );
  if (terminal === undefined) {
    return yield* failure(
      "invalid_request",
      `This thread has no terminal "${terminalId}". Call t3_terminal_list.`,
    );
  }
  return terminal;
});

const terminalFailure = (error: { readonly message: string }) =>
  failure("orchestration_error", error.message);

const write = Effect.fn("TerminalToolkit.write")(function* (
  threadId: string,
  terminalId: string,
  data: string,
) {
  const manager = yield* TerminalManager.TerminalManager;
  const context = yield* Effect.context<
    McpInvocationContext.McpInvocationContext | ThreadManagementService.ThreadManagementService
  >();
  return yield* manager
    .writeAuthorized(
      { threadId, terminalId, data },
      stillFullAccess.pipe(Effect.provideContext(context)),
    )
    .pipe(Effect.mapError(terminalFailure));
});

/** `generation:sequence` of the session's output, which a later read continues from. */
const parseCursor = (cursor: string | undefined) => {
  const match = cursor === undefined ? null : /^(.+):(\d+)$/.exec(cursor);
  if (match === null) return {};
  return { sessionGeneration: match[1]!, afterSequence: Number.parseInt(match[2]!, 10) };
};

/** Terminal output as a person reads it: no escape sequences, each line as last redrawn. */
export const terminalPlainText = (raw: string) =>
  NodeUtil.stripVTControlCharacters(raw)
    .replace(/\r+\n/g, "\n")
    .split("\n")
    .map((line) => line.slice(line.lastIndexOf("\r") + 1))
    .join("\n")
    .replace(/[\x00-\x08\x0b-\x1f\x7f]/g, "");

const handlers = {
  t3_terminal_open: McpToolAccess.actsAsCaller((input) =>
    Effect.gen(function* () {
      yield* requireFullAccess;
      const threadId = yield* callerThreadId;
      const manager = yield* TerminalManager.TerminalManager;
      const cwd = yield* threadWorkspaceRoot(threadId);
      if (cwd === undefined) {
        return yield* failure(
          "invalid_request",
          "This thread has no folder to open a terminal in.",
        );
      }
      const taken = new Set(
        (yield* threadTerminals(threadId)).map((terminal) => terminal.terminalId),
      );
      const base = `${AGENT_TERMINAL_PREFIX}${input.name ?? (yield* Random.nextIntBetween(100, 999))}`;
      let terminalId = base;
      for (let suffix = 2; taken.has(terminalId); suffix += 1) terminalId = `${base}-${suffix}`;
      yield* manager.open({ threadId, terminalId, cwd }).pipe(Effect.mapError(terminalFailure));
      if (input.command !== undefined && input.command.length > 0) {
        yield* write(threadId, terminalId, `${input.command}\r`);
      }
      return info(yield* requireTerminal(threadId, terminalId));
    }),
  ),
  t3_terminal_list: McpToolAccess.readsAsCaller(() =>
    Effect.gen(function* () {
      const terminals = yield* threadTerminals(yield* callerThreadId);
      return { terminals: terminals.map(info) };
    }),
  ),
  t3_terminal_write: McpToolAccess.actsAsCaller((input) =>
    Effect.gen(function* () {
      yield* requireFullAccess;
      const threadId = yield* callerThreadId;
      yield* requireTerminal(threadId, input.terminalId);
      const data = `${input.text ?? ""}${input.key === undefined ? "" : KEYS[input.key]}${input.enter === true ? "\r" : ""}`;
      if (data.length === 0) {
        return yield* failure("invalid_request", "Pass text, key, or enter: true.");
      }
      const written = yield* write(threadId, input.terminalId, data);
      if (!written) {
        return yield* failure(
          "capability_denied",
          `Nothing was typed: terminal "${input.terminalId}" is not running, or this thread lost full access.`,
        );
      }
      return { written };
    }),
  ),
  t3_terminal_read: McpToolAccess.readsAsCaller((input) =>
    Effect.gen(function* () {
      const threadId = yield* callerThreadId;
      const manager = yield* TerminalManager.TerminalManager;
      const summary = yield* requireTerminal(threadId, input.terminalId);
      const since = parseCursor(input.since);
      let snapshot = Option.none<TerminalSessionSnapshot>();
      const stop = yield* manager
        .observeStream({ threadId, terminalId: input.terminalId, ...since }, (event) =>
          Effect.sync(() => {
            if (event.type === "snapshot" && Option.isNone(snapshot)) {
              snapshot = Option.some(event.snapshot);
            }
          }),
        )
        .pipe(Effect.mapError(terminalFailure));
      stop();
      if (Option.isNone(snapshot)) {
        return yield* failure("invalid_request", `Terminal "${input.terminalId}" has closed.`);
      }
      const { history, incremental, sequence, sessionGeneration, status, exitCode } =
        snapshot.value;
      const plain = terminalPlainText(history);
      const maxChars = input.maxChars ?? TERMINAL_READ_DEFAULT_CHARS;
      const kept = plain.length > maxChars ? plain.slice(plain.length - maxChars) : plain;
      return {
        text: kept,
        cursor: `${sessionGeneration ?? "none"}:${sequence ?? 0}`,
        truncated:
          kept.length < plain.length || (input.since !== undefined && incremental !== true),
        status,
        running: summary.hasRunningSubprocess,
        exitCode,
      };
    }),
  ),
  t3_terminal_close: McpToolAccess.actsAsCaller((input) =>
    Effect.gen(function* () {
      yield* requireFullAccess;
      const threadId = yield* callerThreadId;
      if (!input.terminalId.startsWith(AGENT_TERMINAL_PREFIX)) {
        return yield* failure(
          "capability_denied",
          "Agents close only terminals an agent opened. Ask the user to close this one.",
        );
      }
      yield* requireTerminal(threadId, input.terminalId);
      const manager = yield* TerminalManager.TerminalManager;
      yield* manager
        .close({ threadId, terminalId: input.terminalId, deleteHistory: true })
        .pipe(Effect.mapError(terminalFailure));
      return { closed: true };
    }),
  ),
} satisfies McpToolAccess.Handlers<typeof TerminalToolkit.tools>;

export const layer = McpToolAccess.toLayer(TerminalToolkit, handlers);
