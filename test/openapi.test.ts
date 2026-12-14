import { describe, expect, it } from "vitest";
import { OPERATIONS } from "../src/api/operations";
import { buildOpenApiDocument, type WriteSet } from "../src/api/openapi";

const DOCUMENTS: readonly { file: string; set: WriteSet; flags: string }[] = [
  { file: "openapi.json", set: {}, flags: "no write flag" },
  { file: "openapi-sync-write.json", set: { sync: true }, flags: "MCP_SYNC_WRITE_ENABLED=1" },
  {
    file: "openapi-events-write.json",
    set: { events: true },
    flags: "MCP_EVENTS_WRITE_ENABLED=1",
  },
  {
    file: "openapi-all-writes.json",
    set: { sync: true, events: true },
    flags: "both write flags",
  },
];

type Document = ReturnType<typeof buildOpenApiDocument>;

function routes(document: Document): string[] {
  return Object.entries(document.paths).flatMap(([path, item]) =>
    Object.keys(item).map((method) => `${method.toUpperCase()} ${path}`),
  );
}

const writes = (document: Document) =>
  routes(document)
    .filter((route) => !route.startsWith("GET"))
    .sort();

describe("the OpenAPI document", () => {
  for (const { file, set, flags } of DOCUMENTS) {
    it(`is the file that the Worker serves with ${flags}, built from the operation catalog`, async () => {
      // `pnpm openapi:generate` rewrites the files after a change of the catalog.
      await expect(
        `${JSON.stringify(buildOpenApiDocument(OPERATIONS, set), null, 2)}\n`,
      ).toMatchFileSnapshot(`../src/api/${file}`);
    });
  }

  it("lists each write only in the documents of its flag", () => {
    const sync = ["POST /rules/{ruleId}/pause", "POST /rules/{ruleId}/resume", "POST /sync"];
    const events = ["DELETE /events/{eventId}", "PATCH /events/{eventId}", "POST /events"];
    expect(writes(buildOpenApiDocument(OPERATIONS))).toEqual([]);
    expect(writes(buildOpenApiDocument(OPERATIONS, { sync: true }))).toEqual(sync);
    expect(writes(buildOpenApiDocument(OPERATIONS, { events: true }))).toEqual(events);
    expect(writes(buildOpenApiDocument(OPERATIONS, { sync: true, events: true }))).toEqual(
      [...events, ...sync].sort(),
    );
  });

  it("keeps every read of the sync document as in the document of reads", () => {
    const read = buildOpenApiDocument(OPERATIONS);
    const write = buildOpenApiDocument(OPERATIONS, { sync: true });
    for (const [path, item] of Object.entries(read.paths)) {
      expect(write.paths[path]).toEqual(item);
    }
  });

  it("names the conflict code and the event IDs of list_events only with event writes", () => {
    const read = JSON.stringify(buildOpenApiDocument(OPERATIONS, { sync: true }));
    const events = buildOpenApiDocument(OPERATIONS, { events: true });
    expect(read).not.toContain('"conflict"');
    expect(read).not.toContain('"eventId"');
    expect(Object.keys(events.components.responses)).toContain("conflict");
    const list = events.paths["/events"]?.get as {
      responses: { "200": { content: { "application/json": { schema: unknown } } } };
    };
    expect(JSON.stringify(list.responses["200"].content["application/json"].schema)).toContain(
      '"eventId"',
    );
    // The create body requires its arguments; GET and POST share the path.
    const create = events.paths["/events"]?.post as {
      requestBody: { required: boolean; content: { "application/json": { schema: object } } };
    };
    expect(create.requestBody.required).toBe(true);
    expect(create.requestBody.content["application/json"].schema).toMatchObject({
      required: ["calendarId", "title", "start", "end", "requestId"],
    });
  });
});
