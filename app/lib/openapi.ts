export const openApiDocument = {
  openapi: "3.0.3",
  info: {
    title: "Family Scheduler Tasks API",
    version: "1.0.0",
    description: "Authenticated API for the Muse assistant. Dates use Asia/Jerusalem.",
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
          id: { type: "string", format: "uuid" },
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
        },
      },
      Error: {
        type: "object",
        properties: {
          error: { type: "string" },
          code: { type: "string", example: "UNAUTHORIZED" },
        },
      },
    },
  },
  security: [{ bearerApiKey: [] }, { sessionCookie: [] }],
  paths: {
    "/api/tasks": {
      get: {
        summary: "List tasks. With from/to, recurring series expand into dated occurrences.",
        parameters: [
          { name: "from", in: "query", schema: { type: "string", format: "date" } },
          { name: "to", in: "query", schema: { type: "string", format: "date" } },
          { name: "child", in: "query", schema: { type: "string" } },
          { name: "when", in: "query", schema: { type: "string", enum: ["future", "past", "all"] } },
          { name: "recurring", in: "query", schema: { type: "boolean" } },
        ],
        responses: { "200": { description: "Task list" }, "401": { description: "Unauthorized" } },
      },
      post: {
        summary: "Create a task",
        parameters: [{ name: "Idempotency-Key", in: "header", schema: { type: "string" } }],
        responses: { "201": { description: "Created" }, "401": { description: "Unauthorized" }, "403": { description: "Read-only key" } },
      },
    },
    "/api/tasks/{id}": {
      get: { summary: "Get one task", parameters: [{ name: "id", in: "path", required: true, schema: { type: "string" } }], responses: { "200": { description: "Task" }, "404": { description: "Not found" } } },
      patch: { summary: "Update a task", parameters: [{ name: "id", in: "path", required: true, schema: { type: "string" } }], responses: { "200": { description: "Updated" } } },
      delete: { summary: "Delete a task", parameters: [{ name: "id", in: "path", required: true, schema: { type: "string" } }], responses: { "200": { description: "Deleted" } } },
    },
  },
};
