import { describe, expect, it } from "vitest";
import allWritesDocument from "../../src/api/openapi-all-writes.json" with { type: "json" };
import readOnlyDocument from "../../src/api/openapi.json" with { type: "json" };
import { generateApiTypes, type OpenApiDocument } from "../scripts/api-types.ts";

const generate = (document: unknown, readOnly: unknown = readOnlyDocument) =>
  generateApiTypes(document as OpenApiDocument, readOnly as OpenApiDocument);

describe("the types of the REST client", () => {
  it("are the types of the OpenAPI document that the Worker serves", async () => {
    // `pnpm cli:types` rewrites the file after a change of src/api/openapi-all-writes.json.
    await expect(generate(allWritesDocument)).toMatchFileSnapshot("../src/client/api.gen.ts");
  });

  it("refuses a schema keyword that it cannot map to a type", () => {
    const document = structuredClone(allWritesDocument) as unknown as OpenApiDocument;
    const accounts = document.paths["/accounts"]?.get?.responses["200"]?.content?.[
      "application/json"
    ]?.schema as Record<string, unknown>;
    accounts["oneOf"] = [];
    expect(() => generate(document)).toThrow(/list_accounts: JSON Schema keyword "oneOf"/);
  });

  it("refuses an object that allows properties of a schema", () => {
    const document = structuredClone(allWritesDocument) as unknown as OpenApiDocument;
    const problem = document.components.schemas.Problem as Record<string, unknown>;
    problem["additionalProperties"] = { type: "string" };
    expect(() => generate(document)).toThrow(/Problem: an object with additionalProperties/);
  });

  it("marks a property of an answer optional if only a write flag makes the Worker serve it", () => {
    const types = generate(allWritesDocument);
    const calendars = /export type ListCalendarsAnswer = (\{[\s\S]*?\n\});/.exec(types)?.[1] ?? "";
    expect(calendars).toMatch(/\beventsWrite\?: boolean;/);
    // `writable` is in both documents, so it stays required.
    expect(calendars).toMatch(/\bwritable: boolean;/);
  });

  it("refuses answers whose shapes differ beyond a missing property", () => {
    const readOnly = structuredClone(readOnlyDocument) as unknown as OpenApiDocument;
    const answer = readOnly.paths["/accounts"]?.get?.responses["200"]?.content?.["application/json"]
      ?.schema as Record<string, unknown>;
    answer["type"] = "array";
    expect(() => generate(allWritesDocument, readOnly)).toThrow(
      /list_accounts: type object differs from array/,
    );
  });

  describe("compared with the read-only document", () => {
    interface AccountItem {
      required: string[];
      properties: Record<string, Record<string, unknown>>;
    }
    function accountItem(document: unknown): AccountItem {
      const operation = (document as OpenApiDocument).paths["/accounts"]?.get;
      const answer = operation?.responses["200"]?.content?.["application/json"]?.schema;
      if (!answer) throw new Error("list_accounts has no answer schema");
      return (answer as unknown as { properties: { accounts: { items: AccountItem } } }).properties
        .accounts.items;
    }

    it("keeps a property optional that the read-only document does not require", () => {
      const readOnly = structuredClone(readOnlyDocument);
      const item = accountItem(readOnly);
      item.required = item.required.filter((name) => name !== "calendars");
      const types = generate(allWritesDocument, readOnly);
      expect(types).toMatch(/\bcalendars\?: number;/);
      expect(types).toMatch(/\bemail: string;/);
    });

    it("refuses a property whose enum differs", () => {
      const full = structuredClone(allWritesDocument);
      const readOnly = structuredClone(readOnlyDocument);
      accountItem(full).properties["provider"] = { type: "string", enum: ["google", "microsoft"] };
      accountItem(readOnly).properties["provider"] = { type: "string", enum: ["google"] };
      expect(() => generate(full, readOnly)).toThrow(
        /list_accounts\.accounts\.items\.provider: the enum values of the two documents differ/,
      );
    });

    it("refuses a property whose const differs", () => {
      const full = structuredClone(allWritesDocument);
      const readOnly = structuredClone(readOnlyDocument);
      accountItem(full).properties["provider"] = { const: "google" };
      accountItem(readOnly).properties["provider"] = { const: "microsoft" };
      expect(() => generate(full, readOnly)).toThrow(
        /list_accounts\.accounts\.items\.provider: the const value of the two documents differs/,
      );
    });
  });
});
