import { z } from "zod";
import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import {
  buildUrl,
  buildAuthHeader,
  formatResponse,
  formatError,
} from "../utils.js";
import type { SfConfig } from "../utils.js";

/**
 * Read-only Salesforce REST API helper.
 * Hardcoded to GET — no method param, no body param.
 */
async function sf(
  config: SfConfig,
  auth: string,
  path: string,
  params?: Record<string, string>
): Promise<{ text: string; isError?: boolean }> {
  const url = buildUrl(config, path, params);
  try {
    const res = await fetch(url, {
      method: "GET",
      headers: { Authorization: auth, "Content-Type": "application/json" },
    });
    const ct = res.headers.get("content-type") ?? "";
    const data = ct.includes("json") ? await res.json() : await res.text();
    if (!res.ok) return { text: formatError(res.status, data), isError: true };
    return { text: formatResponse(data) };
  } catch (err) {
    return {
      text: `Connection error: ${err instanceof Error ? err.message : String(err)}`,
      isError: true,
    };
  }
}

export function registerNativeTools(server: McpServer, config: SfConfig): void {
  const auth = buildAuthHeader(config);

  // 1. Query (SOQL)
  server.tool(
    "query",
    "Execute a SOQL query against Salesforce. Returns matching records. Use LIMIT/OFFSET for pagination.",
    {
      soql: z.string().describe('SOQL query string (e.g., "SELECT Id, Name FROM Account LIMIT 10")'),
    },
    async ({ soql }) => {
      const r = await sf(config, auth, "/query", { q: soql });
      return { content: [{ type: "text" as const, text: r.text }], isError: r.isError };
    }
  );

  // 2. Search Records (SOSL)
  server.tool(
    "search_records",
    "Execute a SOSL search across multiple Salesforce objects. Returns matching records grouped by object type.",
    {
      sosl: z.string().describe('SOSL search string (e.g., "FIND {Acme} IN ALL FIELDS RETURNING Account(Id, Name), Contact(Id, Name)")'),
    },
    async ({ sosl }) => {
      const r = await sf(config, auth, "/search", { q: sosl });
      return { content: [{ type: "text" as const, text: r.text }], isError: r.isError };
    }
  );

  // 3. Get Record
  server.tool(
    "get_record",
    "Get a single Salesforce record by its ID. Optionally specify which fields to return.",
    {
      sobject_type: z.string().describe('SObject type (e.g., "Account", "Contact", "Opportunity")'),
      record_id: z.string().describe("The 18-character Salesforce record ID"),
      fields: z.string().optional().describe('Comma-separated field names to return (e.g., "Id,Name,Industry"). Omit for all fields.'),
    },
    async ({ sobject_type, record_id, fields }) => {
      const params: Record<string, string> = {};
      if (fields) params.fields = fields;
      const r = await sf(config, auth, `/sobjects/${sobject_type}/${record_id}`, params);
      return { content: [{ type: "text" as const, text: r.text }], isError: r.isError };
    }
  );

  // 4. Get Record by External ID
  server.tool(
    "get_record_by_external_id",
    "Look up a Salesforce record by an external ID field value.",
    {
      sobject_type: z.string().describe('SObject type (e.g., "Account")'),
      field_name: z.string().describe('External ID field API name (e.g., "External_Id__c")'),
      field_value: z.string().describe("The external ID value to look up"),
    },
    async ({ sobject_type, field_name, field_value }) => {
      const r = await sf(config, auth, `/sobjects/${sobject_type}/${field_name}/${field_value}`);
      return { content: [{ type: "text" as const, text: r.text }], isError: r.isError };
    }
  );

  // 5. List Objects
  server.tool(
    "list_objects",
    "List all SObject types available in the org with key metadata (label, queryable, custom, etc.).",
    {},
    async () => {
      const r = await sf(config, auth, "/sobjects");
      return { content: [{ type: "text" as const, text: r.text }], isError: r.isError };
    }
  );

  // 6. Describe Object
  server.tool(
    "describe_object",
    "Get full metadata for an SObject type: fields, record types, child relationships, URLs, and more.",
    {
      sobject_type: z.string().describe('SObject type to describe (e.g., "Account", "Contact", "CustomObject__c")'),
    },
    async ({ sobject_type }) => {
      const r = await sf(config, auth, `/sobjects/${sobject_type}/describe`);
      return { content: [{ type: "text" as const, text: r.text }], isError: r.isError };
    }
  );

  // 7. Get Field Details
  server.tool(
    "get_field_details",
    "Get detailed metadata for a specific field on an SObject (type, picklist values, length, relationships, etc.).",
    {
      sobject_type: z.string().describe('SObject type (e.g., "Account")'),
      field_name: z.string().describe('Field API name (e.g., "Industry", "Custom_Field__c")'),
    },
    async ({ sobject_type, field_name }) => {
      const r = await sf(config, auth, `/sobjects/${sobject_type}/describe`);
      if (r.isError) {
        return { content: [{ type: "text" as const, text: r.text }], isError: true };
      }
      try {
        const describe = JSON.parse(r.text);
        const field = describe.fields?.find(
          (f: { name: string }) => f.name.toLowerCase() === field_name.toLowerCase()
        );
        if (!field) {
          return {
            content: [{ type: "text" as const, text: `Field "${field_name}" not found on ${sobject_type}. Use describe_object to see all available fields.` }],
            isError: true,
          };
        }
        return { content: [{ type: "text" as const, text: formatResponse(field) }] };
      } catch {
        return { content: [{ type: "text" as const, text: r.text }] };
      }
    }
  );

  // 8. Get Record Types
  server.tool(
    "get_record_types",
    "List all record types for an SObject, including IDs, names, developer names, and default status.",
    {
      sobject_type: z.string().describe('SObject type (e.g., "Account", "Opportunity")'),
    },
    async ({ sobject_type }) => {
      const r = await sf(config, auth, `/sobjects/${sobject_type}/describe`);
      if (r.isError) {
        return { content: [{ type: "text" as const, text: r.text }], isError: true };
      }
      try {
        const describe = JSON.parse(r.text);
        const recordTypes = describe.recordTypeInfos ?? [];
        return { content: [{ type: "text" as const, text: formatResponse(recordTypes) }] };
      } catch {
        return { content: [{ type: "text" as const, text: r.text }] };
      }
    }
  );

  // 9. Describe Layout
  server.tool(
    "describe_layout",
    "Get page layout metadata for an SObject, optionally for a specific record type.",
    {
      sobject_type: z.string().describe('SObject type (e.g., "Account")'),
      record_type_id: z.string().optional().describe("Record type ID to get layout for (omit for default)"),
    },
    async ({ sobject_type, record_type_id }) => {
      const path = record_type_id
        ? `/sobjects/${sobject_type}/describe/layouts/${record_type_id}`
        : `/sobjects/${sobject_type}/describe/layouts`;
      const r = await sf(config, auth, path);
      return { content: [{ type: "text" as const, text: r.text }], isError: r.isError };
    }
  );

  // 10. Get Org Limits
  server.tool(
    "get_org_limits",
    "Get current org limits and usage (API calls, storage, SOQL queries, etc.).",
    {},
    async () => {
      const r = await sf(config, auth, "/limits");
      return { content: [{ type: "text" as const, text: r.text }], isError: r.isError };
    }
  );

  // 11. Get Org Info
  server.tool(
    "get_org_info",
    "Get basic org information: name, type, instance, features, and edition.",
    {},
    async () => {
      const r = await sf(config, auth, "/query", {
        q: "SELECT Id, Name, OrganizationType, InstanceName, IsSandbox, LanguageLocaleKey, DefaultLocaleSidKey, TimeZoneSidKey FROM Organization LIMIT 1",
      });
      return { content: [{ type: "text" as const, text: r.text }], isError: r.isError };
    }
  );

  // 12. List Reports
  server.tool(
    "list_reports",
    "List Salesforce reports, optionally filtered by folder name.",
    {
      folder_name: z.string().optional().describe("Filter by folder DeveloperName"),
      limit: z.number().min(1).max(200).default(20).optional().describe("Max reports to return (default 20)"),
    },
    async ({ folder_name, limit = 20 }) => {
      let soql = "SELECT Id, Name, DeveloperName, FolderName, Format, LastRunDate FROM Report";
      if (folder_name) {
        soql += ` WHERE FolderName = '${folder_name.replace(/'/g, "\\'")}'`;
      }
      soql += ` ORDER BY LastRunDate DESC NULLS LAST LIMIT ${limit}`;
      const r = await sf(config, auth, "/query", { q: soql });
      return { content: [{ type: "text" as const, text: r.text }], isError: r.isError };
    }
  );

  // 13. Run Report
  server.tool(
    "run_report",
    "Run a Salesforce report and get its results (synchronous). Returns report metadata and fact data.",
    {
      report_id: z.string().describe("The 18-character report ID"),
    },
    async ({ report_id }) => {
      const r = await sf(config, auth, `/analytics/reports/${report_id}`);
      return { content: [{ type: "text" as const, text: r.text }], isError: r.isError };
    }
  );

  // 14. List Dashboards
  server.tool(
    "list_dashboards",
    "List Salesforce dashboards with their metadata.",
    {
      limit: z.number().min(1).max(200).default(20).optional().describe("Max dashboards to return (default 20)"),
    },
    async ({ limit = 20 }) => {
      const r = await sf(config, auth, "/analytics/dashboards", {
        pageSize: String(limit),
      });
      return { content: [{ type: "text" as const, text: r.text }], isError: r.isError };
    }
  );

  // 15. Get Dashboard
  server.tool(
    "get_dashboard",
    "Get details and component data for a specific Salesforce dashboard.",
    {
      dashboard_id: z.string().describe("The 18-character dashboard ID"),
    },
    async ({ dashboard_id }) => {
      const r = await sf(config, auth, `/analytics/dashboards/${dashboard_id}`);
      return { content: [{ type: "text" as const, text: r.text }], isError: r.isError };
    }
  );

  // 16. Get User
  server.tool(
    "get_user",
    "Get profile information for a specific Salesforce user.",
    {
      user_id: z.string().describe("The 18-character User record ID"),
    },
    async ({ user_id }) => {
      const r = await sf(config, auth, `/sobjects/User/${user_id}`);
      return { content: [{ type: "text" as const, text: r.text }], isError: r.isError };
    }
  );

  // 17. List Users
  server.tool(
    "list_users",
    "List Salesforce users with key details. Optionally filter to active users only.",
    {
      active_only: z.boolean().default(true).optional().describe("Only return active users (default true)"),
      limit: z.number().min(1).max(200).default(50).optional().describe("Max users to return (default 50)"),
    },
    async ({ active_only = true, limit = 50 }) => {
      let soql = "SELECT Id, Name, Username, Email, Profile.Name, UserRole.Name, IsActive, LastLoginDate FROM User";
      if (active_only) soql += " WHERE IsActive = true";
      soql += ` ORDER BY Name ASC LIMIT ${limit}`;
      const r = await sf(config, auth, "/query", { q: soql });
      return { content: [{ type: "text" as const, text: r.text }], isError: r.isError };
    }
  );

  // 18. List Profiles
  server.tool(
    "list_profiles",
    "List Salesforce user profiles with license info.",
    {
      limit: z.number().min(1).max(200).default(50).optional().describe("Max profiles to return (default 50)"),
    },
    async ({ limit = 50 }) => {
      const soql = `SELECT Id, Name, UserLicense.Name, UserType FROM Profile ORDER BY Name ASC LIMIT ${limit}`;
      const r = await sf(config, auth, "/query", { q: soql });
      return { content: [{ type: "text" as const, text: r.text }], isError: r.isError };
    }
  );

  // 19. Get Recently Viewed
  server.tool(
    "get_recently_viewed",
    "Get recently viewed records for the current user.",
    {
      limit: z.number().min(1).max(200).default(20).optional().describe("Max records to return (default 20)"),
    },
    async ({ limit = 20 }) => {
      const r = await sf(config, auth, "/recent", { limit: String(limit) });
      return { content: [{ type: "text" as const, text: r.text }], isError: r.isError };
    }
  );

  // 20. Get Record Count
  server.tool(
    "get_record_count",
    "Get approximate record counts for SObject types in the org.",
    {
      sobject_types: z.string().optional().describe('Comma-separated SObject types to count (e.g., "Account,Contact,Opportunity"). Omit for all.'),
    },
    async ({ sobject_types }) => {
      const params: Record<string, string> = {};
      if (sobject_types) params.sObjects = sobject_types;
      const r = await sf(config, auth, "/limits/recordCount", params);
      return { content: [{ type: "text" as const, text: r.text }], isError: r.isError };
    }
  );

  // 21. Get Related Records
  server.tool(
    "get_related_records",
    "Get records related to a parent record via a relationship (e.g., Contacts on an Account).",
    {
      sobject_type: z.string().describe('Parent SObject type (e.g., "Account")'),
      record_id: z.string().describe("Parent record ID"),
      relationship_name: z.string().describe('Relationship name (e.g., "Contacts", "Opportunities", "Cases")'),
      fields: z.string().optional().describe('Comma-separated fields to return (e.g., "Id,Name,Email")'),
    },
    async ({ sobject_type, record_id, relationship_name, fields }) => {
      const params: Record<string, string> = {};
      if (fields) params.fields = fields;
      const r = await sf(config, auth, `/sobjects/${sobject_type}/${record_id}/${relationship_name}`, params);
      return { content: [{ type: "text" as const, text: r.text }], isError: r.isError };
    }
  );

  // 22. List Record Fields
  server.tool(
    "list_record_fields",
    "Get all field values for a specific record in a compact format (useful for seeing what data a record has).",
    {
      sobject_type: z.string().describe('SObject type (e.g., "Account")'),
      record_id: z.string().describe("The 18-character record ID"),
    },
    async ({ sobject_type, record_id }) => {
      const r = await sf(config, auth, `/sobjects/${sobject_type}/${record_id}`);
      return { content: [{ type: "text" as const, text: r.text }], isError: r.isError };
    }
  );

  // 23. Get API Version
  server.tool(
    "get_api_version",
    "List all available Salesforce REST API versions for this org.",
    {},
    async () => {
      // Absolute path — bypasses the /services/data/v{version} prefix
      const r = await sf(config, auth, "/services/data/");
      return { content: [{ type: "text" as const, text: r.text }], isError: r.isError };
    }
  );
}
