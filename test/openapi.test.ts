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
});
