const scope = (required: "read" | "write" | "admin") => ({
  "x-required-scope": required,
  description: `Required scope: ${required}`,
});

const forbidden = { description: "Insufficient scope", content: { "application/json": { schema: { $ref: "#/components/schemas/Error" } } } };

export const openApiDocument = {
  openapi: "3.0.3",
  info: {
    title: "Family Scheduler API",
    version: "2.0.0",
    description:
      "Authenticated API for the Muse assistant. Dates use Asia/Jerusalem. Scopes: read, write (includes read), admin (includes write). Insufficient scope returns 403 with code INSUFFICIENT_SCOPE. API key management stays in the settings UI.",
  },
  servers: [{ url: "/" }],
  components: {
    securitySchemes: {
      bearerApiKey: { type: "http", scheme: "bearer", bearerFormat: "API key" },
      sessionCookie: { type: "apiKey", in: "cookie", name: "fs_session" },
    },
    schemas: {
      Task: {
        type: "object",
        properties: {
          id: { type: "string" },
          title: { type: "string" },
          date: { type: "string", example: "2027-01-10" },
          start: { type: "string", example: "2027-01-10T16:30:00+02:00" },
          time: { type: "string", example: "16:30" },
          endTime: { type: "string", nullable: true, example: "18:00" },
          location: { type: "string", nullable: true },
          child: { type: "string", example: "ravid" },
          type: { type: "string" },
          isRecurring: { type: "boolean" },
          completed: { type: "boolean" },
          notes: { type: "string", nullable: true },
          archived: { type: "boolean" },
          seriesId: { type: "string", nullable: true },
          occurrence: { type: "boolean" },
          recurringTemplateId: { type: "string", nullable: true },
          timezone: { type: "string", example: "Asia/Jerusalem" },
          eveningBefore: { type: "boolean" },
        },
      },
      FamilyMember: {
        type: "object",
        properties: {
          id: { type: "string", example: "amit" },
          name: { type: "string", example: "עמית" },
          color: { type: "string", example: "#0E9594" },
        },
      },
      CombinedAssignee: {
        type: "object",
        properties: {
          id: { type: "string", example: "amit_alin" },
          label: { type: "string", example: "עמית ואלין" },
          colors: { type: "array", items: { type: "string" } },
          color: { type: "string", example: "linear-gradient(90deg, #0E9594 50%, #7C3AED 50%)" },
        },
      },
      Error: {
        type: "object",
        properties: {
          error: { type: "string" },
          code: { type: "string", example: "INSUFFICIENT_SCOPE" },
          required: { type: "string", example: "admin" },
        },
      },
    },
  },
  security: [{ bearerApiKey: [] }, { sessionCookie: [] }],
  paths: {
    "/api/schedule": {
      get: {
        summary: "Read one week of the board, including recurring templates and Saturday Johnny. Send Authorization: Bearer muse_... . A trailing newline or quotes around the key are ignored.",
        ...scope("read"),
        parameters: [
          { name: "weekStart", in: "query", schema: { type: "string", format: "date" } },
          { name: "start", in: "query", schema: { type: "string", format: "date" } },
          { name: "end", in: "query", schema: { type: "string", format: "date" } },
        ],
        responses: { "200": { description: "Events for the requested week" }, "401": { description: "Unauthorized" }, "403": forbidden },
      },
    },
    "/api/tasks": {
      get: {
        summary: "List tasks. With from/to, recurring series expand into dated occurrences. Saturday Johnny walks are generated from the stored 3-week rotation.",
        ...scope("read"),
        parameters: [
          { name: "from", in: "query", schema: { type: "string", format: "date" } },
          { name: "to", in: "query", schema: { type: "string", format: "date" } },
          { name: "child", in: "query", schema: { type: "string" } },
          { name: "when", in: "query", schema: { type: "string", enum: ["future", "past", "all"] } },
          { name: "recurring", in: "query", schema: { type: "boolean" } },
        ],
        responses: { "200": { description: "Task list" }, "401": { description: "Unauthorized" }, "403": forbidden },
      },
      post: {
        summary: "Create a one-off task or a recurring series",
        ...scope("write"),
        parameters: [{ name: "Idempotency-Key", in: "header", schema: { type: "string" } }],
        responses: { "201": { description: "Created" }, "401": { description: "Unauthorized" }, "403": forbidden },
      },
    },
    "/api/tasks/{id}": {
      get: { summary: "Get one task or occurrence", ...scope("read"), parameters: [{ name: "id", in: "path", required: true, schema: { type: "string" } }], responses: { "200": { description: "Task" }, "404": { description: "Not found" } } },
      patch: { summary: "Edit a series or one-off. An occurrence id edits only that date. A johnny-sat-YYYY-MM-DD-morning|noon id swaps that Saturday only.", ...scope("write"), parameters: [{ name: "id", in: "path", required: true, schema: { type: "string" } }], responses: { "200": { description: "Updated" }, "403": forbidden } },
      delete: { summary: "Delete a series or one-off. An occurrence id skips that date only. A johnny-sat id skips that Saturday slot without changing the cycle.", ...scope("write"), parameters: [{ name: "id", in: "path", required: true, schema: { type: "string" } }], responses: { "200": { description: "Deleted" }, "403": forbidden } },
    },
    "/api/tasks/{id}/occurrence": {
      patch: { summary: "Edit a single occurrence of a recurring series", ...scope("write"), parameters: [{ name: "id", in: "path", required: true, schema: { type: "string" } }], responses: { "200": { description: "Occurrence updated" }, "403": forbidden } },
    },
    "/api/tasks/{id}/skip": {
      post: { summary: "Skip a single occurrence without deleting the series", ...scope("write"), parameters: [{ name: "id", in: "path", required: true, schema: { type: "string" } }], responses: { "200": { description: "Occurrence skipped" }, "403": forbidden } },
    },
    "/api/tasks/bulk": {
      post: { summary: "Create many tasks with duplicate detection. onDuplicate=merge updates the existing row.", ...scope("write"), responses: { "201": { description: "Created, duplicates, merged" }, "403": forbidden } },
    },
    "/api/tasks/merge": {
      post: { summary: "Merge duplicate tasks into keepId and delete dropIds", ...scope("write"), responses: { "200": { description: "Merged" }, "403": forbidden } },
    },
    "/api/import/preview": {
      post: { summary: "Preview detected events and return duplicates and conflicts", ...scope("write"), responses: { "200": { description: "Preview with duplicates and conflicts" }, "403": forbidden } },
    },
    "/api/import/commit": {
      post: { summary: "Confirm an import preview and save selected non-duplicate events", ...scope("write"), responses: { "200": { description: "Imported" }, "403": forbidden } },
    },
    "/api/family": {
      get: { summary: "List family members and combined assignees", ...scope("admin"), responses: { "200": { description: "Members and combined assignees" }, "403": forbidden } },
      post: { summary: "Add a family member", ...scope("admin"), responses: { "201": { description: "Created" }, "403": forbidden } },
    },
    "/api/family/{id}": {
      patch: { summary: "Change a member name or color", ...scope("admin"), parameters: [{ name: "id", in: "path", required: true, schema: { type: "string" } }], responses: { "200": { description: "Updated" }, "403": forbidden } },
      delete: { summary: "Delete a member only if they have no tasks", ...scope("admin"), parameters: [{ name: "id", in: "path", required: true, schema: { type: "string" } }], responses: { "200": { description: "Deleted" }, "409": { description: "Member still has tasks" }, "403": forbidden } },
    },
    "/api/backup": {
      get: { summary: "Export a JSON backup of schedule, roster, settings, Johnny rotation, and memory rules", ...scope("admin"), responses: { "200": { description: "Backup" }, "403": forbidden } },
    },
    "/api/backup/restore": {
      post: { summary: "Restore from a backup after typing RESTORE. A fresh backup is saved first.", ...scope("admin"), responses: { "200": { description: "Restored" }, "403": forbidden } },
    },
    "/api/backup/auto": {
      get: { summary: "Write the weekly automatic backup. Cron only.", responses: { "200": { description: "Saved or skipped" }, "401": { description: "Unauthorized" } } },
    },
    "/api/settings": {
      get: { summary: "Read board branding, notification defaults, and stored memory rules", ...scope("admin"), responses: { "200": { description: "Settings" }, "403": forbidden } },
      patch: { summary: "Update branding, notification defaults, and stored memory rules", ...scope("admin"), responses: { "200": { description: "Updated settings" }, "403": forbidden } },
    },
    "/api/audit": {
      get: {
        summary: "Recent audit entries with filters",
        ...scope("admin"),
        parameters: [
          { name: "actor", in: "query", schema: { type: "string" } },
          { name: "action", in: "query", schema: { type: "string" } },
          { name: "entity", in: "query", schema: { type: "string" } },
          { name: "from", in: "query", schema: { type: "string" } },
          { name: "to", in: "query", schema: { type: "string" } },
          { name: "limit", in: "query", schema: { type: "integer" } },
        ],
        responses: { "200": { description: "Audit entries" }, "403": forbidden },
      },
    },
    "/api/invites": {
      get: { summary: "List invite links, including who they were created for and whether they were used", ...scope("admin"), responses: { "200": { description: "Invites" }, "403": forbidden } },
      post: { summary: "Create an invite link. Optional intendedFor names the family member.", ...scope("admin"), responses: { "200": { description: "Invite created" }, "403": forbidden } },
    },
    "/api/invites/{id}": {
      delete: { summary: "Revoke an invite link", ...scope("admin"), parameters: [{ name: "id", in: "path", required: true, schema: { type: "string" } }], responses: { "200": { description: "Revoked" }, "403": forbidden } },
    },
    "/api/auth/users": {
      get: { summary: "List family accounts with last login and disabled state. Session admin only.", responses: { "200": { description: "Users" }, "403": { description: "Admin session required" } } },
    },
    "/api/auth/sessions": {
      get: { summary: "List active sessions. Session admin only.", responses: { "200": { description: "Sessions" }, "403": { description: "Admin session required" } } },
    },
    "/api/auth/sessions/{id}": {
      delete: { summary: "Revoke one active session. Session admin only.", parameters: [{ name: "id", in: "path", required: true, schema: { type: "string" } }], responses: { "200": { description: "Revoked" }, "404": { description: "Not found" } } },
    },
    "/api/openapi.json": {
      get: { summary: "This OpenAPI document", ...scope("read"), responses: { "200": { description: "OpenAPI JSON" }, "401": { description: "Unauthorized" } } },
    },
  },
};
