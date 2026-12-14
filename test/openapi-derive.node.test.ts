import { describe, expect, it } from "vitest";
import allWritesFile from "../src/api/openapi-all-writes.json";
import { buildOpenApiDocument, type WriteSet } from "../src/api/openapi";
import { deriveOpenApiDocument, openApiDocumentFor } from "../src/api/openapi-document";
import { OPERATIONS } from "../src/api/operations";

const SETS: readonly { set: WriteSet; flags: string }[] = [
  { set: {}, flags: "no write flag" },
  { set: { sync: true }, flags: "MCP_SYNC_WRITE_ENABLED=1" },
  { set: { events: true }, flags: "MCP_EVENTS_WRITE_ENABLED=1" },
  { set: { sync: true, events: true }, flags: "both write flags" },
];

describe("the OpenAPI document that the Worker derives", () => {
  for (const { set, flags } of SETS) {
    it(`has the bytes of the document built from the catalog with ${flags}`, () => {
      const built = buildOpenApiDocument(OPERATIONS, set);
      const derived = openApiDocumentFor(set);
      // The Worker serves the compact text: key order, texts and values all count.
      expect(JSON.stringify(derived)).toBe(JSON.stringify(built));
      expect(JSON.stringify(derived, null, 2)).toBe(JSON.stringify(built, null, 2));
    });
  }

  it("does not change the shared document of all writes", () => {
    const before = JSON.stringify(allWritesFile);
    for (const { set } of SETS) deriveOpenApiDocument(allWritesFile as never, OPERATIONS, set);
    expect(JSON.stringify(allWritesFile)).toBe(before);
  });

  it("derives once per set of flags", () => {
    for (const { set } of SETS)
      expect(openApiDocumentFor(set)).toBe(openApiDocumentFor({ ...set }));
  });

  it("derives a document within a generous CPU bound", () => {
    const runs = 20;
    const start = performance.now();
    for (let run = 0; run < runs; run += 1) {
      for (const { set } of SETS) deriveOpenApiDocument(allWritesFile as never, OPERATIONS, set);
    }
    const perDocument = (performance.now() - start) / (runs * SETS.length);
    console.info(`openapi derive: ${perDocument.toFixed(3)} ms per document`);
    expect(perDocument).toBeLessThan(5);
  });
});
