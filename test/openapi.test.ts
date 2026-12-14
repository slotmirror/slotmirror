import { describe, expect, it } from "vitest";
import { OPERATIONS } from "../src/api/operations";
import { buildOpenApiDocument } from "../src/api/openapi";

describe("the OpenAPI document", () => {
  it("is the file that the Worker serves, built from the operation catalog", async () => {
    // `pnpm openapi:generate` rewrites the file after a change of the catalog.
    await expect(
      `${JSON.stringify(buildOpenApiDocument(OPERATIONS), null, 2)}\n`,
    ).toMatchFileSnapshot("../src/api/openapi.json");
  });

  it("is the file that the Worker serves with MCP_SYNC_WRITE_ENABLED=1, with the writes", async () => {
    await expect(
      `${JSON.stringify(buildOpenApiDocument(OPERATIONS, { writes: true }), null, 2)}\n`,
    ).toMatchFileSnapshot("../src/api/openapi-sync-write.json");
  });

  it("lists the writes only in the document with writes", () => {
    const read = buildOpenApiDocument(OPERATIONS);
    const write = buildOpenApiDocument(OPERATIONS, { writes: true });
    const methods = (document: { paths: Record<string, object> }) =>
      Object.entries(document.paths).flatMap(([path, item]) =>
        Object.keys(item).map((method) => `${method.toUpperCase()} ${path}`),
      );
    expect(methods(read).filter((route) => route.startsWith("POST"))).toEqual([]);
    expect(
      methods(write)
        .filter((route) => route.startsWith("POST"))
        .sort(),
    ).toEqual(["POST /rules/{ruleId}/pause", "POST /rules/{ruleId}/resume", "POST /sync"]);
    // Every read stays the same in both.
    for (const [path, item] of Object.entries(read.paths)) {
      expect(write.paths[path]).toEqual(item);
    }
  });
});
