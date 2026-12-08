import { describe, expect, it } from "vitest";
import openApiDocument from "../../src/api/openapi.json" with { type: "json" };
import { generateApiTypes, type OpenApiDocument } from "../scripts/api-types.ts";

describe("the types of the REST client", () => {
  it("are the types of the OpenAPI document that the Worker serves", async () => {
    // `pnpm cli:types` rewrites the file after a change of src/api/openapi.json.
    await expect(generateApiTypes(openApiDocument as OpenApiDocument)).toMatchFileSnapshot(
      "../src/client/api.gen.ts",
    );
  });

  it("refuses a schema keyword that it cannot map to a type", () => {
    const document = structuredClone(openApiDocument) as unknown as OpenApiDocument;
    const accounts = document.paths["/accounts"]?.get.responses["200"]?.content?.[
      "application/json"
    ]?.schema as Record<string, unknown>;
    accounts["oneOf"] = [];
    expect(() => generateApiTypes(document)).toThrow(/list_accounts: JSON Schema keyword "oneOf"/);
  });

  it("refuses an object that allows properties of a schema", () => {
    const document = structuredClone(openApiDocument) as unknown as OpenApiDocument;
    const problem = document.components.schemas.Problem as Record<string, unknown>;
    problem["additionalProperties"] = { type: "string" };
    expect(() => generateApiTypes(document)).toThrow(
      /Problem: an object with additionalProperties/,
    );
  });
});
