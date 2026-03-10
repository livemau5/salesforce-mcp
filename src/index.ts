#!/usr/bin/env node

import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { resolveConfig } from "./utils.js";
import { registerSearchTool } from "./tools/search.js";
import { registerExecuteTool } from "./tools/execute.js";
import { registerNativeTools } from "./tools/native.js";

const config = resolveConfig();

const server = new McpServer({
  name: "salesforce-mcp",
  version: "1.0.0",
});

registerNativeTools(server, config);
registerSearchTool(server);
registerExecuteTool(server, config);

async function main() {
  const transport = new StdioServerTransport();
  await server.connect(transport);
  console.error("Salesforce MCP server running on stdio (read-only mode)");
}

main().catch((error) => {
  console.error("Fatal error:", error);
  process.exit(1);
});
