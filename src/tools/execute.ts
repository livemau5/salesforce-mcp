import { z } from "zod";
import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import {
  buildUrl,
  buildAuthHeader,
  formatResponse,
  formatError,
} from "../utils.js";
import type { SfConfig } from "../utils.js";

const executeSchema = {
  path: z
    .string()
    .describe(
      'Salesforce REST API path (e.g., "/sobjects/Account/describe", "/query?q=SELECT+Id+FROM+Account"). ' +
        'Relative paths are prefixed with /services/data/v{version}. Absolute paths starting with /services/ are used as-is.'
    ),
  params: z
    .record(z.string())
    .optional()
    .describe(
      'Query parameters (e.g., { "q": "SELECT Id FROM Account LIMIT 10" })'
    ),
};

export function registerExecuteTool(server: McpServer, config: SfConfig): void {
  const authHeader = buildAuthHeader(config);

  server.tool(
    "execute",
    "Execute any Salesforce REST API GET request. Read-only — only GET requests are supported. Use the search tool first to discover available endpoints and their parameters.",
    executeSchema,
    async (params) => {
      const { path, params: queryParams } = params;

      const url = buildUrl(config, path, queryParams);

      try {
        const response = await fetch(url, {
          method: "GET",
          headers: {
            Authorization: authHeader,
            "Content-Type": "application/json",
          },
        });

        const contentType = response.headers.get("content-type") ?? "";
        let data: unknown;
        if (contentType.includes("application/json") || contentType.includes("application/octet-stream")) {
          data = await response.json();
        } else {
          data = await response.text();
        }

        if (!response.ok) {
          return {
            content: [{ type: "text", text: formatError(response.status, data) }],
            isError: true,
          };
        }

        return {
          content: [{ type: "text", text: formatResponse(data) }],
        };
      } catch (err) {
        const message = err instanceof Error ? err.message : "Unknown error occurred";
        return {
          content: [{ type: "text", text: `Connection error: ${message}` }],
          isError: true,
        };
      }
    }
  );
}
