import type { servedToolkitRegistration } from "./McpHttpServer.ts";
import * as TerminalHandlers from "./toolkits/terminal/handlers.ts";
import { TerminalToolkit } from "./toolkits/terminal/tools.ts";

/**
 * The personal fork's own MCP toolkits; add fork tools here, not to `layerTools`.
 * McpHttpServer passes its registration in, so this module does not import it back.
 */
export const layerPersonalToolkits = (register: typeof servedToolkitRegistration) =>
  register(TerminalToolkit, TerminalHandlers.layer);
