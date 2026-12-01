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
  const sent: { url: string; body: string; headers: Headers; init: RequestInit }[] = [];
  afterEach(() => {
    vi.unstubAllGlobals();
    sent.length = 0;
  });

  interface Options {
    cf?: Record<string, unknown>;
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
        init,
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

  // Every field of IncomingRequestCfProperties except country, as the type lists it. A field that a
  // later workers-types version adds makes this object a type error. A field left out would be
  // undefined in a leak, and JSON.stringify drops undefined. Strings are lowercase, so that a leak
  // in a header name (Headers lowercases names) is found as well.
  type WithoutIndex<T> = { [K in keyof T as string extends K ? never : K]-?: T[K] };
  const leakingCf: Omit<WithoutIndex<IncomingRequestCfProperties>, "country"> = {
    asn: 987654321,
    asOrganization: "distinctive telecom",
    clientAcceptEncoding: "gzip-distinctive",
    clientTcpRtt: 7654321,
    colo: "vie-distinctive",
    edgeRequestKeepAliveStatus: 5,
    httpProtocol: "http/9.9-distinctive",
    requestPriority: "weight=99-distinctive",
    tlsVersion: "tlsv9.9-distinctive",
    tlsCipher: "cipher-distinctive",
    tlsExportedAuthenticator: {
      clientHandshake: "client-handshake-distinctive",
      serverHandshake: "server-handshake-distinctive",
      clientFinished: "client-finished-distinctive",
      serverFinished: "server-finished-distinctive",
    },
    botManagement: {
      score: 414141,
      verifiedBot: true,
      corporateProxy: true,
      staticResource: true,
      detectionIds: [424242],
      ja3Hash: "ja3-distinctive",
    },
    clientTrustScore: 434343,
    hostMetadata: { tenant: "tenant-distinctive" },
    tlsClientAuth: {
      certPresented: "1",
      certVerified: "SUCCESS",
      certRevoked: "0",
      certIssuerDN: "issuer-dn-distinctive",
      certSubjectDN: "subject-dn-distinctive",
      certIssuerDNRFC2253: "issuer-dn-rfc2253-distinctive",
      certSubjectDNRFC2253: "subject-dn-rfc2253-distinctive",
      certIssuerDNLegacy: "issuer-dn-legacy-distinctive",
      certSubjectDNLegacy: "subject-dn-legacy-distinctive",
      certSerial: "serial-distinctive",
      certIssuerSerial: "issuer-serial-distinctive",
      certSKI: "ski-distinctive",
      certIssuerSKI: "issuer-ski-distinctive",
      certFingerprintSHA1: "sha1-distinctive",
      certFingerprintSHA256: "sha256-distinctive",
      certNotBefore: "not-before-distinctive",
      certNotAfter: "not-after-distinctive",
      certRFC9440: "rfc9440-distinctive",
      certRFC9440TooLarge: true,
      certChainRFC9440: "chain-rfc9440-distinctive",
      certChainRFC9440TooLarge: true,
    },
    isEUCountry: "1",
    continent: "EU",
    city: "graz-distinctive",
    postalCode: "8010-distinctive",
    latitude: "47.0707123",
    longitude: "15.4395123",
    timezone: "europe/distinctive",
    region: "styria-distinctive",
    regionCode: "st-distinctive",
    metroCode: "metro-distinctive",
  };
  // The strings and numbers inside cf, at any depth, for the readable second check. Values under
  // six characters ("EU", "1") also occur in the legitimate request, so the check skips them.
  const leaves = (value: unknown): string[] =>
    typeof value === "string" || typeof value === "number"
      ? [String(value).toLowerCase()]
      : value && typeof value === "object"
        ? Object.values(value).flatMap(leaves)
        : [];
  const toBase64 = (text: string) => btoa(String.fromCharCode(...new TextEncoder().encode(text)));
  const withCountry = (event: { properties?: Record<string, unknown> }) => ({
    ...event,
    properties: { ...event.properties, $geoip_country_code: "AT" },
  });
  const single = { event: "a", properties: { path: "/" } };
  const original = JSON.parse(batch("a", "b"));
  const stream = (text: string) => () =>
    new ReadableStream({
      start(controller) {
        controller.enqueue(new TextEncoder().encode(text));
        controller.close();
      },
    });
  const oversized = batch("a").replace('"path":"/"', `"path":"${"x".repeat(MAX_BODY_BYTES)}"`);

  // One row per body shape. `marked` is the body after the Worker added the country code, for the
  // shapes that it changes. `encode` turns that JSON text into the wire format of the shape.
  interface Shape {
    shape: string;
    text: string;
    body?: () => string | ReadableStream;
    query?: string;
    requestHeaders?: Record<string, string>;
    marked?: unknown;
    encode?: (json: string) => string;
  }
  const batchMarked = { ...original, batch: original.batch.map(withCountry) };
  const shapes: Shape[] = [
    { shape: "a JSON batch", text: batch("a", "b"), marked: batchMarked },
    {
      shape: "a single JSON event",
      text: JSON.stringify(single),
      marked: withCountry(single),
    },
    {
      shape: "a Base64 body",
      text: toBase64(batch("a", "b")),
      query: "?compression=base64",
      marked: batchMarked,
      encode: toBase64,
    },
    { shape: "a body that is not JSON", text: "not json" },
    { shape: "a body over the size limit", text: oversized },
    {
      shape: "a declared length over the size limit",
      text: batch("a"),
      requestHeaders: { "content-length": String(MAX_BODY_BYTES + 1) },
    },
    { shape: "a chunked body", text: batch("a"), body: stream(batch("a")) },
    { shape: "a body that is too deep", text: deepBody() },
    { shape: "valid JSON without an event object", text: "[1]" },
  ];
  const cases = ["AT", "XX", "T1"].flatMap((cfCountry) =>
    shapes.map((shape) => ({ ...shape, name: `${shape.shape} from ${cfCountry}`, cfCountry })),
  );

  it.each(cases)(
    "sends only the country code from cf for $name",
    async ({ cfCountry, text, body, query = "", requestHeaders, marked, encode = (t) => t }) => {
      const changed = cfCountry === "AT" && marked !== undefined;
      const out = await post(body ? body() : text, {
        cf: { country: cfCountry, ...leakingCf },
        query,
        headers: requestHeaders,
      });
      expect(out.url).toBe(`https://eu.i.posthog.com/e/${query}`);
      expect(Object.fromEntries(out.headers)).toEqual({
        "content-type": "application/json",
        "x-forwarded-for": "203.0.113.9",
      });
      expect(Object.keys(out.init).sort()).toEqual(["body", "headers", "method", "redirect"]);
      expect(out.init.method).toBe("POST");
      expect(out.init.redirect).toBe("manual");
      expect(out.body).toBe(changed ? encode(JSON.stringify(marked)) : text);
      const everything = [out.url, out.body, ...[...out.headers].flat()].join("\n").toLowerCase();
      for (const value of leaves(leakingCf).filter((v) => v.length >= 6)) {
        expect(everything).not.toContain(value);
      }
    },
  );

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
