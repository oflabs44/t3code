import type { T3McpToolDefinition } from "./t3McpToolPresentation.ts";

const terminalTool = (labels: T3McpToolDefinition["labels"]): T3McpToolDefinition => ({
  displayName: `${labels[0]} ${labels[3]}`,
  labels,
  icon: "t3-code",
  summaryAction: "terminal",
});

/** Work log copy for the personal fork's own MCP tools. */
export const PERSONAL_T3_MCP_TOOL_DEFINITIONS = {
  t3_terminal_open: terminalTool(["Open", "Opening", "Opened", "a terminal"]),
  t3_terminal_list: terminalTool(["List", "Listing", "Listed", "terminals"]),
  t3_terminal_write: terminalTool(["Type", "Typing", "Typed", "in a terminal"]),
  t3_terminal_read: terminalTool(["Read", "Reading", "Read", "terminal output"]),
  t3_terminal_close: terminalTool(["Close", "Closing", "Closed", "a terminal"]),
} satisfies Record<string, T3McpToolDefinition>;
