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
const country = (event: unknown) =>
  (event as { properties: Record<string, unknown> }).properties.$geoip_country_code;

describe("country transform", () => {
  it("adds the country to every event of a batch and keeps the other fields", () => {
    const out = JSON.parse(addCountryToJson(batch("a", "b"), "AT")!);
    expect(out.batch.map(country)).toEqual(["AT", "AT"]);
    expect(out.batch[0].properties.path).toBe("/");
    expect(out.api_key).toBe("phc_test");
  });

  it("accepts a single event and an array of events", () => {
    const single = JSON.parse(addCountryToJson('{"event":"a"}', "DE")!);
    expect(country(single)).toBe("DE");
    const list = JSON.parse(addCountryToJson('[{"event":"a"},{"event":"b"}]', "DE")!);
    expect(list.map(country)).toEqual(["DE", "DE"]);
  });

  it("returns nothing for bad JSON or an unexpected shape", () => {
    expect(addCountryToJson("not json", "AT")).toBeUndefined();
    expect(addCountryToJson("[]", "AT")).toBeUndefined();
    expect(addCountryToJson('{"batch":[1]}', "AT")).toBeUndefined();
    expect(addCountryToJson('"text"', "AT")).toBeUndefined();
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

  async function post(body: string, cf: { country?: string } | undefined, query = "") {
    vi.stubGlobal("fetch", async (url: string, init: RequestInit) => {
      sent.push({
        url,
        body: await new Response(init.body).text(),
        headers: new Headers(init.headers),
      });
      return new Response("ok");
    });
    const request = new Request(`https://slotmirror.com/ingest/e/${query}`, {
      method: "POST",
      body,
      headers: { "content-type": "application/json", "cf-connecting-ip": "203.0.113.9" },
      ...(cf ? { cf } : {}),
    });
    await worker.fetch(request, { ASSETS: {} as Fetcher });
    return sent[0]!;
  }

  it("forwards the event with the country from Cloudflare", async () => {
    const out = await post(batch("a"), { country: "AT" });
    expect(out.url).toBe("https://eu.i.posthog.com/e/");
    expect(country(JSON.parse(out.body).batch[0])).toBe("AT");
    expect(out.body).not.toContain("203.0.113.9");
  });

  it("forwards the body unchanged without a country or with bad JSON", async () => {
    expect((await post(batch("a"), { country: "XX" })).body).toBe(batch("a"));
    sent.length = 0;
    expect((await post("not json", { country: "AT" })).body).toBe("not json");
    sent.length = 0;
    expect((await post(batch("a"), undefined)).body).toBe(batch("a"));
  });

  it("forwards an oversized body unchanged", async () => {
    const big = batch("a").replace('"path":"/"', `"path":"${"x".repeat(MAX_BODY_BYTES)}"`);
    expect((await post(big, { country: "AT" })).body).toBe(big);
  });
});
