/**
 * Builds the TypeScript types of the REST API from its OpenAPI document with every write
 * (`src/api/openapi-all-writes.json`).
 * The client in `cli/src/client/` imports the result, `api.gen.ts`, so its types cannot drift from
 * the answers that the Worker serves: `cli/test/api-types.node.test.ts` fails if the file and this
 * function differ, and `pnpm cli:types` rewrites the file.
 *
 * The document uses a small part of JSON Schema. A keyword outside that part throws, so that a new
 * construct in the catalog fails here instead of turning into a wrong type.
 */

interface Schema {
  type?: string;
  properties?: Record<string, Schema>;
  required?: string[];
  additionalProperties?: boolean;
  minLength?: number;
  items?: Schema;
  enum?: unknown[];
  const?: unknown;
  anyOf?: Schema[];
  description?: string;
}

interface Parameter {
  name: string;
  in: string;
  required: boolean;
  description?: string;
  schema: Schema;
}

interface OperationObject {
  operationId: string;
  parameters?: Parameter[];
  requestBody?: { required: boolean; content: Record<string, { schema: Schema }> };
  responses: Record<string, { content?: Record<string, { schema: Schema }> }>;
}

export interface OpenApiDocument {
  paths: Record<string, Partial<Record<Method, OperationObject>>>;
  components: { schemas: { Problem: Schema } };
}

const METHODS = ["get", "post", "patch", "delete"] as const;
type Method = (typeof METHODS)[number];

/** Keywords that only annotate or limit a value. They do not change its TypeScript type. */
const ANNOTATIONS = new Set([
  "$schema",
  "description",
  "title",
  "minLength",
  "maxLength",
  "pattern",
  "maxItems",
  "minimum",
  "maximum",
]);
const STRUCTURE = new Set([
  "type",
  "properties",
  "required",
  "additionalProperties",
  "items",
  "enum",
  "const",
  "anyOf",
]);

/** The operation of the document that is no operation of the catalog. */
const OPENAPI_OPERATION = "get_openapi_document";

function pascalCase(name: string): string {
  return name.replace(/(^|_)([a-z])/g, (_, _separator: string, letter: string) =>
    letter.toUpperCase(),
  );
}

function propertyKey(name: string): string {
  return /^[A-Za-z_$][\w$]*$/.test(name) ? name : JSON.stringify(name);
}

function comment(text: string | undefined, indent: string): string {
  return text ? `${indent}/** ${text.replaceAll("*/", "*\\/")} */\n` : "";
}

function typeOf(schema: Schema, indent: string, where: string): string {
  for (const keyword of Object.keys(schema)) {
    if (!ANNOTATIONS.has(keyword) && !STRUCTURE.has(keyword)) {
      throw new Error(`${where}: JSON Schema keyword "${keyword}" has no type mapping`);
    }
  }
  if (schema.anyOf) {
    return schema.anyOf
      .map((option, index) => typeOf(option, indent, `${where}.anyOf[${index}]`))
      .join(" | ");
  }
  if ("const" in schema) return JSON.stringify(schema.const);
  if (schema.enum) return schema.enum.map((value) => JSON.stringify(value)).join(" | ");
  switch (schema.type) {
    case "string":
    case "boolean":
    case "null":
      return schema.type;
    case "number":
    case "integer":
      return "number";
    case "array": {
      if (!schema.items) throw new Error(`${where}: an array without items`);
      return `Array<${typeOf(schema.items, indent, `${where}.items`)}>`;
    }
    case "object":
      return objectType(schema, indent, where);
    default:
      throw new Error(`${where}: type ${JSON.stringify(schema.type)} has no type mapping`);
  }
}

function objectType(schema: Schema, indent: string, where: string): string {
  // A problem may carry extension members (RFC 9457); the type names the known ones.
  if (schema.additionalProperties !== undefined && schema.additionalProperties !== false) {
    throw new Error(`${where}: an object with additionalProperties has no type mapping`);
  }
  const required = new Set(schema.required ?? []);
  const inner = `${indent}  `;
  const lines = Object.entries(schema.properties ?? {}).map(([name, property]) => {
    const optional = required.has(name) ? "" : "?";
    const type = typeOf(property, inner, `${where}.${name}`);
    return `${comment(property.description, inner)}${inner}${propertyKey(name)}${optional}: ${type};`;
  });
  return lines.length === 0 ? "Record<string, never>" : `{\n${lines.join("\n")}\n${indent}}`;
}

function parametersType(
  parameters: readonly Parameter[],
  location: "query" | "path",
  where: string,
): string {
  const own = parameters.filter((parameter) => {
    if (parameter.in !== "query" && parameter.in !== "path") {
      throw new Error(`${where}: parameter in ${parameter.in}`);
    }
    return parameter.in === location;
  });
  if (own.length === 0) return "Record<string, never>";
  const lines = own.map((parameter) => {
    const optional = parameter.required ? "" : "?";
    const type = typeOf(parameter.schema, "  ", `${where}.${parameter.name}`);
    return `${comment(parameter.description, "  ")}  ${propertyKey(parameter.name)}${optional}: ${type};`;
  });
  return `{\n${lines.join("\n")}\n}`;
}

function errorCodes(document: OpenApiDocument): unknown[] {
  const codes = document.components.schemas.Problem.properties?.["code"]?.enum;
  if (!codes) throw new Error("Problem: code has no enum");
  return codes;
}

export function generateApiTypes(document: OpenApiDocument): string {
  const blocks: string[] = [
    "// Generated from src/api/openapi.json by cli/scripts/api-types.ts. Do not edit: `pnpm cli:types`",
    "// rewrites this file, and cli/test/api-types.node.test.ts fails if it differs.",
    "",
    "/** An RFC 9457 problem: the body of every error answer. */",
    `export type Problem = ${typeOf(document.components.schemas.Problem, "", "Problem")};`,
    "",
    "/** The codes of the error catalog. Codes are added, never renamed. */",
    `export const ERROR_CODES: readonly Problem["code"][] = ${JSON.stringify(errorCodes(document))};`,
  ];
  const operations: {
    name: string;
    method: Method;
    path: string;
    type: string;
    body: boolean;
  }[] = [];
  for (const [path, item] of Object.entries(document.paths)) {
    for (const method of METHODS) {
      const operation = item[method];
      if (!operation || operation.operationId === OPENAPI_OPERATION) continue;
      const name = operation.operationId;
      const type = pascalCase(name);
      const verb = `${method.toUpperCase()} ${path}`;
      const answer = operation.responses["200"]?.content?.["application/json"]?.schema;
      if (!answer) throw new Error(`${name}: no JSON answer for 200`);
      const parameters = operation.parameters ?? [];
      const bodySchema = operation.requestBody?.content["application/json"]?.schema;
      if (operation.requestBody && !bodySchema) throw new Error(`${name}: no JSON request body`);
      blocks.push(
        "",
        `/** The query parameters of \`${verb}\` (\`${name}\`). */`,
        `export type ${type}Parameters = ${parametersType(parameters, "query", name)};`,
        "",
        `/** The path parameters of \`${verb}\` (\`${name}\`). */`,
        `export type ${type}PathParameters = ${parametersType(parameters, "path", name)};`,
      );
      if (bodySchema) {
        blocks.push(
          "",
          `/** The JSON body of \`${verb}\` (\`${name}\`). */`,
          `export type ${type}Body = ${typeOf(bodySchema, "", `${name}.body`)};`,
        );
      }
      blocks.push(
        "",
        `/** The answer of \`${verb}\` (\`${name}\`). */`,
        `export type ${type}Answer = ${typeOf(answer, "", name)};`,
      );
      operations.push({
        name,
        method,
        path,
        type,
        body: bodySchema !== undefined,
      });
    }
  }
  blocks.push(
    "",
    "/** Each operation of the REST API: its method and path, its parameters, body and answer. */",
    "export interface Operations {",
    ...operations.flatMap(({ name, method, path, type, body }) => [
      `  ${name}: {`,
      `    method: ${JSON.stringify(method.toUpperCase())};`,
      `    path: ${JSON.stringify(path)};`,
      `    parameters: ${type}Parameters;`,
      `    pathParameters: ${type}PathParameters;`,
      `    body: ${body ? `${type}Body` : "undefined"};`,
      `    answer: ${type}Answer;`,
      "  };",
    ]),
    "}",
    "",
    "export type OperationName = keyof Operations;",
    "",
    "/** The path of each operation below `/api/v1`. `{name}` marks a path parameter. */",
    'export const OPERATION_PATHS: { readonly [N in OperationName]: Operations[N]["path"] } = {',
    ...operations.map(({ name, path }) => `  ${name}: ${JSON.stringify(path)},`),
    "};",
    "",
    "/** The HTTP method of each operation. */",
    'export const OPERATION_METHODS: { readonly [N in OperationName]: Operations[N]["method"] } = {',
    ...operations.map(({ name, method }) => `  ${name}: ${JSON.stringify(method.toUpperCase())},`),
    "};",
    "",
  );
  return blocks.join("\n");
}
