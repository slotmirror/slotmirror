import allWritesDocument from "./openapi-all-writes.json";
import { componentsOf, descriptionOf, listed, type WriteSet } from "./openapi";
import { OPERATIONS, type Operation } from "./operations";

/**
 * The OpenAPI document that a deployment serves. The build ships one document, the one with every
 * write, and this module cuts it down to the writes of the active flags. The result is the text
 * that `buildOpenApiDocument` writes for that set, key for key: the cut keeps the order of the
 * paths and of the keys inside them.
 *
 * What differs between the sets:
 * - the write methods, which `listed` selects by permission, as the build does;
 * - the answer schemas of `list_calendars` and `list_events`, which gain fields with event writes;
 *   without them the catalog holds the schema (`outputSchema`), as the build reads it;
 * - `info.description` and the components, which the build writes through the same helpers.
 */

interface Item {
  [method: string]: { responses?: Record<string, unknown> } & object;
}

interface Document {
  info: object;
  paths: Record<string, Item>;
  components: object;
}

/** The answer schema of the 200 response, replaced by `schema`, with the key order kept. */
function withAnswerSchema(get: object, schema: object): object {
  const { responses } = get as { responses: Record<string, { content: Record<string, object> }> };
  const ok = responses["200"];
  return {
    ...get,
    responses: {
      ...responses,
      "200": {
        ...ok,
        content: { ...ok?.content, "application/json": { schema } },
      },
    },
  };
}

function readItem(item: Item, operation: Operation | undefined, set: WriteSet): Item {
  const get = item["get"];
  if (set.events || !operation?.withEventWrites || !get) return item;
  return { ...item, get: withAnswerSchema(get, operation.outputSchema) };
}

/** Derive the document of `set` from the document of all writes. Exported for the tests. */
export function deriveOpenApiDocument(
  all: Document,
  operations: readonly Operation[],
  set: WriteSet,
): Document {
  const paths: Record<string, Item> = {};
  for (const [path, item] of Object.entries(all.paths)) {
    const here = operations.filter((operation) => operation.path === path);
    const reads = here.find((operation) => !operation.write);
    const kept: Item = {};
    for (const [method, value] of Object.entries(readItem(item, reads, set))) {
      const write = here.find(
        (operation) =>
          operation.write && (operation.write.method ?? "POST").toLowerCase() === method,
      );
      if (!write || listed(write, set)) kept[method] = value;
    }
    if (Object.keys(kept).length > 0) paths[path] = kept;
  }
  return {
    ...all,
    info: { ...all.info, description: descriptionOf(set) },
    paths,
    components: componentsOf(set),
  };
}

const memo = new Map<string, Document>();

/** The document for `set`. It is derived once per isolate and set, never per request. */
export function openApiDocumentFor(set: WriteSet): Document {
  const key = `${Boolean(set.sync)}:${Boolean(set.events)}`;
  let document = memo.get(key);
  if (!document) {
    document = deriveOpenApiDocument(allWritesDocument as unknown as Document, OPERATIONS, set);
    memo.set(key, document);
  }
  return document;
}
