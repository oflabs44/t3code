import { OrchestratorMcpFailure, TerminalSessionStatus } from "@t3tools/contracts";
import * as Schema from "effect/Schema";
import { McpSchema, Tool, Toolkit } from "effect/ai";

import * as ProjectService from "../../../project/ProjectService.ts";
import * as ThreadManagementService from "../../../orchestration-v2/ThreadManagementService.ts";
import * as TerminalManager from "../../../terminal/Manager.ts";
import * as McpInvocationContext from "../../McpInvocationContext.ts";

/** Terminals an agent opens carry this prefix; agents may close only these. */
export const AGENT_TERMINAL_PREFIX = "agent-";

export const TERMINAL_READ_DEFAULT_CHARS = 8_000;
const TERMINAL_READ_MAX_CHARS = 64_000;

const TerminalId = Schema.String.check(Schema.isMinLength(1), Schema.isMaxLength(128)).annotate({
  description: "From t3_terminal_open or t3_terminal_list.",
});

const Command = Schema.String.check(Schema.isMaxLength(16_000));

const dependencies = [
  McpInvocationContext.McpInvocationContext,
  ThreadManagementService.ThreadManagementService,
  ProjectService.ProjectService,
  TerminalManager.TerminalManager,
];

const TerminalInfo = Schema.Struct({
  terminalId: Schema.String,
  label: Schema.String,
  cwd: Schema.String,
  status: TerminalSessionStatus,
  running: Schema.Boolean,
  exitCode: Schema.NullOr(Schema.Int),
  openedByAgent: Schema.Boolean,
});

const TerminalOpenTool = Tool.make("t3_terminal_open", {
  description:
    "Open a terminal in this thread's folder. The user sees it live in the thread's terminal panel and can type too. Full-access threads only.",
  parameters: Schema.Struct({
    name: Schema.optional(
      Schema.String.check(Schema.isPattern(/^[a-z0-9][a-z0-9-]{0,39}$/)).annotate({
        description: "Short tab name: lowercase letters, digits, dashes.",
      }),
    ),
    command: Schema.optional(Command.annotate({ description: "Run this first." })),
  }),
  success: TerminalInfo,
  failure: OrchestratorMcpFailure,
  dependencies,
})
  .annotate(Tool.Title, "Open terminal")
  .annotate(Tool.Readonly, false)
  .annotate(Tool.Destructive, false)
  .annotate(Tool.Idempotent, false)
  .annotate(Tool.OpenWorld, false)
  .annotate(McpSchema.EnabledWhen, McpInvocationContext.hiddenFromOutsideClients);

const TerminalListTool = Tool.make("t3_terminal_list", {
  description: "List this thread's terminals, including the user's.",
  // No `parameters`: Tool.EmptyParams serializes to the `type: "object"` MCP requires.
  success: Schema.Struct({ terminals: Schema.Array(TerminalInfo) }),
  failure: OrchestratorMcpFailure,
  dependencies,
})
  .annotate(Tool.Title, "List terminals")
  .annotate(Tool.Readonly, true)
  .annotate(Tool.Destructive, false)
  .annotate(Tool.Idempotent, true)
  .annotate(Tool.OpenWorld, false)
  .annotate(McpSchema.EnabledWhen, McpInvocationContext.hiddenFromOutsideClients);

const TerminalWriteTool = Tool.make("t3_terminal_write", {
  description:
    "Type into a terminal an agent opened in this thread: text, then key, then Enter if enter is true. Full-access threads only.",
  parameters: Schema.Struct({
    terminalId: TerminalId,
    text: Schema.optional(Command),
    key: Schema.optional(
      Schema.Literals([
        "ctrl_c",
        "ctrl_d",
        "ctrl_z",
        "ctrl_l",
        "escape",
        "tab",
        "up",
        "down",
        "left",
        "right",
      ]),
    ),
    enter: Schema.optional(Schema.Boolean.annotate({ description: "Default false." })),
  }),
  success: Schema.Struct({ written: Schema.Boolean }),
  failure: OrchestratorMcpFailure,
  dependencies,
})
  .annotate(Tool.Title, "Type in terminal")
  .annotate(Tool.Readonly, false)
  .annotate(Tool.Destructive, true)
  .annotate(Tool.Idempotent, false)
  .annotate(Tool.OpenWorld, false)
  .annotate(McpSchema.EnabledWhen, McpInvocationContext.hiddenFromOutsideClients);

const TerminalReadTool = Tool.make("t3_terminal_read", {
  description:
    "Read a terminal's recent output as plain text. Pass the returned cursor as since to get only newer output. The user's terminals need full access.",
  parameters: Schema.Struct({
    terminalId: TerminalId,
    since: Schema.optional(
      Schema.String.check(Schema.isMaxLength(256)).annotate({
        description: "Cursor from an earlier read.",
      }),
    ),
    maxChars: Schema.optional(
      Schema.Int.check(Schema.isBetween({ minimum: 1, maximum: TERMINAL_READ_MAX_CHARS })).annotate(
        { description: `Newest output kept. Default ${TERMINAL_READ_DEFAULT_CHARS}.` },
      ),
    ),
  }),
  success: Schema.Struct({
    text: Schema.String,
    cursor: Schema.String,
    truncated: Schema.Boolean.annotate({
      description: "Older output was left out, or since no longer applied.",
    }),
    status: TerminalSessionStatus,
    running: Schema.Boolean,
    exitCode: Schema.NullOr(Schema.Int),
  }),
  failure: OrchestratorMcpFailure,
  dependencies,
})
  .annotate(Tool.Title, "Read terminal")
  .annotate(Tool.Readonly, true)
  .annotate(Tool.Destructive, false)
  .annotate(Tool.Idempotent, true)
  .annotate(Tool.OpenWorld, false)
  .annotate(McpSchema.EnabledWhen, McpInvocationContext.hiddenFromOutsideClients);

const TerminalCloseTool = Tool.make("t3_terminal_close", {
  description: "Close a terminal that an agent opened in this thread, and stop what runs in it.",
  parameters: Schema.Struct({ terminalId: TerminalId }),
  success: Schema.Struct({ closed: Schema.Boolean }),
  failure: OrchestratorMcpFailure,
  dependencies,
})
  .annotate(Tool.Title, "Close terminal")
  .annotate(Tool.Readonly, false)
  .annotate(Tool.Destructive, true)
  .annotate(Tool.Idempotent, true)
  .annotate(Tool.OpenWorld, false)
  .annotate(McpSchema.EnabledWhen, McpInvocationContext.hiddenFromOutsideClients);

export const TerminalToolkit = Toolkit.make(
  TerminalOpenTool,
  TerminalListTool,
  TerminalWriteTool,
  TerminalReadTool,
  TerminalCloseTool,
);
