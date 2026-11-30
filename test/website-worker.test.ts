import { afterEach, describe, expect, it, vi } from "vitest";
import {
  MAX_BODY_BYTES,
  addCountryToBody,
  addCountryToJson,
  usableCountry,
} from "../website/src/lib/country";
import worker from "../website/worker";

const batch = (...names: string[]) =>
  JSON.stringify({
    api_key: "phc_test",
    batch: names.map((event) => ({ event, properties: { path: "/" } })),
    sent_at: "2026-11-30T10:00:00.000Z",
  });
const bytes = (text: string) => new TextEncoder().encode(text).buffer as ArrayBuffer;
// A valid event whose properties hold nested arrays. It passes the event shape check.
const deepBody = (depth = 9000) =>
  `{"event":"a","properties":{"x":${"[".repeat(depth)}${"]".repeat(depth)}}}`;
// The deepest body that fits the size limit. Without the depth guard, the transform returns a
// string for it in workerd (measured), so the guard is what returns nothing.
const deepestBody = () => deepBody(31_000);
// A single event whose total nesting depth is exactly `depth`: the event object is level 1 and
// properties is level 2. The rest is one value nested inside properties, in arrays or objects.
const eventAtDepth = (depth: number, open: "[" | "{") => {
  const inner = depth - 2;
  const nested =
    open === "["
      ? "[".repeat(inner) + "]".repeat(inner)
      : '{"a":'.repeat(inner - 1) + "{}" + "}".repeat(inner - 1);
  return `{"event":"a","properties":{"x":${nested}}}`;
};
const country = (event: unknown) =>
  (event as { properties: Record<string, unknown> }).properties.$geoip_country_code;

describe("country transform", () => {
  it("adds the country to every event of a batch and keeps the other fields", () => {
    const out = JSON.parse(addCountryToJson(batch("a", "b"), "AT")!);
    expect(out.batch.map(country)).toEqual(["AT", "AT"]);
    expect(out.batch[0].properties.path).toBe("/");
    expect(out.api_key).toBe("phc_test");
  });

  it("accepts a single event but not a bare array", () => {
    const single = JSON.parse(addCountryToJson('{"event":"a"}', "DE")!);
    expect(country(single)).toBe("DE");
    expect(addCountryToJson('[{"event":"a"}]', "DE")).toBeUndefined();
  });

  it("returns nothing for bad JSON or an unexpected shape", () => {
    expect(addCountryToJson("not json", "AT")).toBeUndefined();
    expect(addCountryToJson("[]", "AT")).toBeUndefined();
    expect(addCountryToJson('{"batch":[1]}', "AT")).toBeUndefined();
    expect(addCountryToJson('"text"', "AT")).toBeUndefined();
  });

  it("returns nothing for deep JSON inside valid properties, with strings and escapes ignored", () => {
    expect(addCountryToJson(deepBody(), "AT")).toBeUndefined();
    const text = JSON.stringify({ event: "a", properties: { s: '[[[{{{"\\' + "[".repeat(40) } });
    expect(JSON.parse(addCountryToJson(text, "AT")!).properties.$geoip_country_code).toBe("AT");
  });

  it.each(["[", "{"] as const)("accepts nesting of depth 32 and rejects 33 with %s", (open) => {
    const at32 = JSON.parse(addCountryToJson(eventAtDepth(32, open), "AT")!);
    expect(at32.properties.$geoip_country_code).toBe("AT");
    expect(addCountryToJson(eventAtDepth(33, open), "AT")).toBeUndefined();
  });

  it("returns nothing for the deepest body that fits the size limit", () => {
    expect(deepestBody().length).toBeLessThan(MAX_BODY_BYTES);
    expect(addCountryToJson(deepestBody(), "AT")).toBeUndefined();
  });

  it("returns nothing for deep JSON, many events, a bad event or non-object properties", () => {
    expect(addCountryToJson(deepBody(), "AT")).toBeUndefined();
    const many = JSON.stringify({ batch: Array.from({ length: 101 }, () => ({ event: "a" })) });
    expect(addCountryToJson(many, "AT")).toBeUndefined();
    expect(addCountryToJson('{"batch":[{"event":"a"},{"x":1}]}', "AT")).toBeUndefined();
    expect(addCountryToJson('{"event":"a","properties":[1]}', "AT")).toBeUndefined();
    expect(addCountryToJson('{"event":"a","properties":null}', "AT")).toBeUndefined();
  });

  it("returns nothing for a missing or unusable country", () => {
    for (const value of [undefined, null, "", "XX", "T1", "at", "AUT", 5]) {
      expect(usableCountry(value)).toBeUndefined();
      expect(addCountryToJson(batch("a"), value)).toBeUndefined();
    }
  });

  it("returns nothing for an oversized body", () => {
    const big = batch("a").replace('"path":"/"', `"path":"${"x".repeat(MAX_BODY_BYTES)}"`);
    expect(addCountryToBody(bytes(big), "AT", false)).toBeUndefined();
  });

  it("handles the Base64 body of sendBeacon, including non-ASCII text", () => {
    const text = batch("ä");
    const encoded = btoa(String.fromCharCode(...new TextEncoder().encode(text)));
    const out = addCountryToBody(bytes(encoded), "AT", true)!;
    const decoded = new TextDecoder().decode(Uint8Array.from(atob(out), (c) => c.charCodeAt(0)));
    expect(JSON.parse(decoded).batch.map(country)).toEqual(["AT"]);
    expect(JSON.parse(decoded).batch[0].event).toBe("ä");
    expect(addCountryToBody(bytes("%%%"), "AT", true)).toBeUndefined();
  });
});

describe("worker /ingest/e/", () => {
  const sent: { url: string; body: string; headers: Headers }[] = [];
  afterEach(() => {
    vi.unstubAllGlobals();
    sent.length = 0;
  });

  interface Options {
    cf?: { country?: string };
    query?: string;
    headers?: Record<string, string>;
    body?: BodyInit;
  }

  async function post(body: string | ReadableStream, options: Options = {}) {
    vi.stubGlobal("fetch", async (url: string, init: RequestInit) => {
      sent.push({
        url,
        body: await new Response(init.body).text(),
        headers: new Headers(init.headers),
      });
      return new Response("ok");
    });
    const request = new Request(`https://slotmirror.com/ingest/e/${options.query ?? ""}`, {
      method: "POST",
      body,
      headers: {
        "content-type": "application/json",
        "cf-connecting-ip": "203.0.113.9",
        // A browser request carries its length. A Request built in workerd from a string does not.
        ...(typeof body === "string" ? { "content-length": String(new Blob([body]).size) } : {}),
        ...options.headers,
      },
      ...(options.cf ? { cf: options.cf } : {}),
      ...(body instanceof ReadableStream ? { duplex: "half" } : {}),
    } as RequestInit);
    await worker.fetch(request, { ASSETS: {} as Fetcher });
    return sent[0]!;
  }

  const at = { cf: { country: "AT" } };

  it("shows that a Request built from a string has no content-length header", () => {
    const request = new Request("https://slotmirror.com/", { method: "POST", body: "abc" });
    expect(request.headers.get("content-length")).toBeNull();
  });

  it("forwards the event with the country from Cloudflare", async () => {
    const out = await post(batch("a"), at);
    expect(out.url).toBe("https://eu.i.posthog.com/e/");
    expect(country(JSON.parse(out.body).batch[0])).toBe("AT");
    expect(out.body).not.toContain("203.0.113.9");
  });

  it("forwards the body unchanged without a country or with bad JSON", async () => {
    expect((await post(batch("a"), { cf: { country: "XX" } })).body).toBe(batch("a"));
    sent.length = 0;
    expect((await post("not json", at)).body).toBe("not json");
    sent.length = 0;
    expect((await post(batch("a"))).body).toBe(batch("a"));
  });

  it("forwards an oversized body unchanged", async () => {
    const big = batch("a").replace('"path":"/"', `"path":"${"x".repeat(MAX_BODY_BYTES)}"`);
    expect((await post(big, at)).body).toBe(big);
  });

  it("forwards a body with a declared length above the limit unchanged", async () => {
    const headers = { "content-length": String(MAX_BODY_BYTES + 1) };
    const out = await post(batch("a"), { ...at, headers });
    expect(out.body).toBe(batch("a"));
  });

  it("forwards a chunked body without a length unchanged", async () => {
    const stream = new ReadableStream({
      start(controller) {
        controller.enqueue(new TextEncoder().encode(batch("a")));
        controller.close();
      },
    });
    const out = await post(stream, at);
    expect(out.body).toBe(batch("a"));
  });

  it("forwards a very deep JSON body unchanged", async () => {
    const deep = deepBody();
    expect(deep.length).toBeLessThan(MAX_BODY_BYTES);
    expect((await post(deep, at)).body).toBe(deep);
  });

  it("forwards an event without a string name unchanged", async () => {
    const body = JSON.stringify({ batch: [{ event: "a" }, { properties: {} }] });
    expect((await post(body, at)).body).toBe(body);
  });

  it("adds the country to a Base64 sendBeacon body and keeps URL and content type", async () => {
    const encoded = btoa(String.fromCharCode(...new TextEncoder().encode(batch("a"))));
    const out = await post(encoded, {
      ...at,
      query: "?compression=base64&ver=1",
      headers: { "content-type": "text/plain" },
    });
    expect(out.url).toBe("https://eu.i.posthog.com/e/?compression=base64&ver=1");
    expect(out.headers.get("content-type")).toBe("text/plain");
    const decoded = new TextDecoder().decode(
      Uint8Array.from(atob(out.body), (c) => c.charCodeAt(0)),
    );
    expect(JSON.parse(decoded).batch.map(country)).toEqual(["AT"]);
  });
});
