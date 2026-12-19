import * as NodeOS from "node:os";

import { expect, it } from "@effect/vitest";
import {
  EnvironmentId,
  EventId,
  MessageId,
  ProjectId,
  ProviderInstanceId,
  RunId,
  type RuntimeMode,
  ThreadId,
} from "@t3tools/contracts";
import type { PtyExitEvent } from "@t3tools/shared/PtyAdapter";
import { SpawnExecutableResolution } from "@t3tools/shared/shell";
import * as DateTime from "effect/DateTime";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import { McpSchema, McpServer } from "effect/ai";

import * as McpToolkitSupport from "../../../../testkit/McpToolkitSupport.ts";
import * as ServerConfig from "../../../config.ts";
import * as ProjectionStore from "../../../orchestration-v2/ProjectionStore.ts";
import * as TerminalManager from "../../../terminal/Manager.ts";
import * as McpHttpServer from "../../McpHttpServer.ts";
import * as McpInvocationContext from "../../McpInvocationContext.ts";
import * as McpToolAccessTestkit from "../../McpToolAccess.testkit.ts";
import { layerPersonalToolkits } from "../../personalToolkits.ts";
import { terminalPlainText } from "./handlers.ts";

const EPOCH = DateTime.makeUnsafe("2026-01-01T00:00:00.000Z");
const codex = ProviderInstanceId.make("codex");
const projectId = ProjectId.make("project:terminal-test");
const ownerThread = ThreadId.make("thread:terminal-owner");
const otherThread = ThreadId.make("thread:terminal-other");
const supervisedThread = ThreadId.make("thread:terminal-supervised");

class Pty {
  readonly writes: string[] = [];
  readonly #data = new Set<(data: string) => void>();
  readonly pid: number;
  constructor(pid: number) {
    this.pid = pid;
  }
  write(data: string | Buffer) {
    this.writes.push(data.toString());
  }
  resize() {}
  kill() {}
  onData(listener: (data: string) => void) {
    this.#data.add(listener);
    return () => this.#data.delete(listener);
  }
  onExit(_listener: (event: PtyExitEvent) => void) {
    return () => {};
  }
  emit(data: string) {
    for (const listener of this.#data) listener(data);
  }
}

const ptys: Pty[] = [];

const layerTerminalManager = Layer.effect(
  TerminalManager.TerminalManager,
  Effect.flatMap(ServerConfig.ServerConfig, (config) =>
    TerminalManager.makeWithOptions({
      logsDir: config.terminalLogsDir,
      shellResolver: () => "/bin/sh",
      processKillGraceMs: 0,
      ptyAdapter: {
        spawn: () =>
          Effect.sync(() => {
            const pty = new Pty(9000 + ptys.length);
            ptys.push(pty);
            return pty;
          }),
      },
      subprocessInspector: () =>
        Effect.succeed({ hasRunningSubprocess: false, childCommand: null, processIds: [] }),
      foregroundProcessGroup: (pid) => Effect.succeed(pid),
    }).pipe(Effect.provideService(SpawnExecutableResolution, (command) => command)),
  ),
);

const seedThread = (
  projections: ProjectionStore.ProjectionStoreV2["Service"],
  threadId: ThreadId,
  runtimeMode: RuntimeMode,
) =>
  Effect.gen(function* () {
    yield* projections.apply({
      id: EventId.make(`thread:${threadId}`),
      type: "thread.created",
      threadId,
      occurredAt: EPOCH,
      payload: {
        ...McpToolAccessTestkit.idleThreadProjection({
          ...McpToolAccessTestkit.liveThreadShell(threadId, { runtimeMode }),
          projectId,
        }).thread,
        worktreePath: NodeOS.tmpdir(),
      },
    });
    const runId = RunId.make(`run:${threadId}`);
    yield* projections.apply({
      id: EventId.make(`run:${threadId}`),
      type: "run.updated",
      threadId,
      runId,
      occurredAt: EPOCH,
      payload: {
        id: runId,
        threadId,
        ordinal: 1,
        providerInstanceId: codex,
        modelSelection: { instanceId: codex, model: "gpt-5" },
        providerThreadId: null,
        userMessageId: MessageId.make(`msg:${threadId}`),
        rootNodeId: null,
        activeAttemptId: null,
        status: "running",
        requestedAt: EPOCH,
        startedAt: EPOCH,
        completedAt: null,
        checkpointId: null,
        contextHandoffId: null,
      },
    });
  });

const layer = layerPersonalToolkits(McpHttpServer.servedToolkitRegistration).pipe(
  Layer.provideMerge(McpHttpServer.layerInProcessMcpServer),
  Layer.provideMerge(
    Layer.effectDiscard(
      Effect.gen(function* () {
        const projections = yield* ProjectionStore.ProjectionStoreV2;
        yield* seedThread(projections, ownerThread, "full-access");
        yield* seedThread(projections, otherThread, "full-access");
        yield* seedThread(projections, supervisedThread, "approval-required");
      }),
    ),
  ),
  Layer.provideMerge(layerTerminalManager),
  Layer.provideMerge(McpToolkitSupport.makeMcpTestBaseLayer({ name: "mcp-terminal-toolkit" })),
);

const client = McpSchema.McpServerClient.of({
  clientId: 1,
  clientCapabilities: {},
  clientInfo: { name: "mcp-test", version: "1.0.0" },
  protocolVersion: "2025-06-18",
  initializePayload: {
    protocolVersion: "2025-06-18",
    capabilities: {},
    clientInfo: { name: "mcp-test", version: "1.0.0" },
  },
  getClient: Effect.die("unused"),
});

const call = (threadId: ThreadId, name: string, args: Record<string, unknown> = {}) =>
  Effect.flatMap(McpServer.McpServer, (server) => server.callTool({ name, arguments: args })).pipe(
    Effect.provideService(McpInvocationContext.McpInvocationContext, {
      environmentId: EnvironmentId.make("environment-terminal-test"),
      requestNamespace: `session:${threadId}`,
      thread: { threadId, providerSessionId: `session:${threadId}`, providerInstanceId: codex },
      client: undefined,
      capabilities: new Set<McpInvocationContext.McpCapability>(),
      issuedAt: 1,
    }),
    Effect.provideService(McpSchema.McpServerClient, client),
  );

const result = <A>(response: {
  readonly isError?: boolean | undefined;
  readonly structuredContent?: unknown;
}) => {
  expect(response.isError, JSON.stringify(response)).not.toBe(true);
  return response.structuredContent as A;
};

const refusal = (response: {
  readonly isError?: boolean | undefined;
  readonly content: ReadonlyArray<unknown>;
}) => {
  expect(response.isError).toBe(true);
  return JSON.stringify(response.content);
};

const emitAndSettle = (pty: Pty, data: string) =>
  Effect.gen(function* () {
    const manager = yield* TerminalManager.TerminalManager;
    const seen = yield* Deferred.make<void>();
    const stop = yield* manager.subscribe((event) =>
      event.type === "output" && event.data.includes(data)
        ? Deferred.succeed(seen, undefined).pipe(Effect.asVoid)
        : Effect.void,
    );
    pty.emit(data);
    yield* Deferred.await(seen);
    stop();
  });

it.layer(layer)("terminal tools", (it) => {
  it.effect("open, type, read only new output, and close a thread's terminal", () =>
    Effect.gen(function* () {
      const opened = result<{ terminalId: string; openedByAgent: boolean }>(
        yield* call(ownerThread, "t3_terminal_open", { name: "dev", command: "echo hi" }),
      );
      expect(opened).toMatchObject({ terminalId: "agent-dev", openedByAgent: true });
      const pty = ptys.at(-1)!;
      expect(pty.writes).toContain("echo hi\r");

      yield* emitAndSettle(pty, "hi\r\n");
      const first = result<{ text: string; cursor: string }>(
        yield* call(ownerThread, "t3_terminal_read", { terminalId: "agent-dev" }),
      );
      expect(first.text).toContain("hi\n");

      yield* emitAndSettle(pty, "\x1b[31mnext\x1b[0m\r\n");
      const next = result<{ text: string; truncated: boolean }>(
        yield* call(ownerThread, "t3_terminal_read", {
          terminalId: "agent-dev",
          since: first.cursor,
        }),
      );
      expect(next).toMatchObject({ text: "next\n", truncated: false });

      result(
        yield* call(ownerThread, "t3_terminal_write", { terminalId: "agent-dev", key: "ctrl_c" }),
      );
      expect(pty.writes.at(-1)).toBe("\x03");

      result(yield* call(ownerThread, "t3_terminal_close", { terminalId: "agent-dev" }));
      const listed = result<{ terminals: ReadonlyArray<unknown> }>(
        yield* call(ownerThread, "t3_terminal_list"),
      );
      expect(listed.terminals).toEqual([]);
    }),
  );

  it.effect("gives parallel opens of one name separate shells", () =>
    Effect.gen(function* () {
      const opened = yield* Effect.forEach(
        [1, 2],
        () => call(ownerThread, "t3_terminal_open", { name: "twin" }),
        { concurrency: "unbounded" },
      );
      expect(
        opened.map((response) => result<{ terminalId: string }>(response).terminalId).toSorted(),
      ).toEqual(["agent-twin", "agent-twin-2"]);
      yield* Effect.flatMap(TerminalManager.TerminalManager, (manager) =>
        manager.close({ threadId: ownerThread }),
      );
    }),
  );

  it.effect("reaches no other thread's terminal", () =>
    Effect.gen(function* () {
      result(yield* call(ownerThread, "t3_terminal_open", { name: "private" }));
      const pty = ptys.at(-1)!;
      const writes = pty.writes.length;

      expect(
        result<{ terminals: ReadonlyArray<unknown> }>(yield* call(otherThread, "t3_terminal_list"))
          .terminals,
      ).toEqual([]);
      for (const [tool, args] of [
        ["t3_terminal_read", { terminalId: "agent-private" }],
        ["t3_terminal_write", { terminalId: "agent-private", text: "id", enter: true }],
        ["t3_terminal_close", { terminalId: "agent-private" }],
      ] as const) {
        expect(refusal(yield* call(otherThread, tool, args))).toContain("no terminal");
      }
      expect(pty.writes.length).toBe(writes);
      result(yield* call(ownerThread, "t3_terminal_close", { terminalId: "agent-private" }));
    }),
  );

  it.effect("refuses to open, type, close, or read the user's terminals without full access", () =>
    Effect.gen(function* () {
      const spawned = ptys.length;
      expect(
        refusal(yield* call(supervisedThread, "t3_terminal_open", { command: "rm -rf x" })),
      ).toContain("full-access");
      expect(ptys.length).toBe(spawned);

      const manager = yield* TerminalManager.TerminalManager;
      for (const terminalId of ["agent-left", "term-1"]) {
        yield* manager.open({ threadId: supervisedThread, terminalId, cwd: NodeOS.tmpdir() });
      }
      const agentPty = ptys.at(-2)!;
      expect(
        refusal(
          yield* call(supervisedThread, "t3_terminal_write", {
            terminalId: "agent-left",
            text: "id",
            enter: true,
          }),
        ),
      ).toContain("full-access");
      expect(agentPty.writes).toEqual([]);
      expect(
        refusal(yield* call(supervisedThread, "t3_terminal_close", { terminalId: "agent-left" })),
      ).toContain("full-access");
      expect(
        refusal(yield* call(supervisedThread, "t3_terminal_read", { terminalId: "term-1" })),
      ).toContain("full-access");
      yield* manager.close({ threadId: supervisedThread });
    }),
  );

  it.effect("types into and closes only terminals an agent opened", () =>
    Effect.gen(function* () {
      const manager = yield* TerminalManager.TerminalManager;
      yield* manager.open({ threadId: ownerThread, terminalId: "term-1", cwd: NodeOS.tmpdir() });
      const pty = ptys.at(-1)!;
      expect(
        refusal(
          yield* call(ownerThread, "t3_terminal_write", {
            terminalId: "term-1",
            text: "id",
            enter: true,
          }),
        ),
      ).toContain("only terminals an agent opened");
      expect(pty.writes).toEqual([]);
      expect(
        refusal(yield* call(ownerThread, "t3_terminal_close", { terminalId: "term-1" })),
      ).toContain("only terminals an agent opened");
      yield* manager.close({ threadId: ownerThread });
    }),
  );
});

it("reads terminal output as plain text", () => {
  expect(terminalPlainText("\x1b[1mbold\x1b[0m\r\n10%\r50%\r100%\r\nok\x07")).toBe(
    "bold\n100%\nok",
  );
});
