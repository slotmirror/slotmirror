import { describe, expect, it } from "vitest";
import {
  apiBaseUrl,
  CLIENT_FUNCTIONS,
  createClient,
  OPERATION_METHODS,
  OPERATION_PATHS,
} from "../src/client/index.ts";
import { fakeFetch, jsonAnswer, problemAnswer, TOKEN } from "./fake-fetch.ts";

const ACCOUNTS = '{"accounts":[],"truncated":false}';

describe("the REST client", () => {
  it("has one function for each operation of the OpenAPI document", async () => {
    const { fetch, requests } = fakeFetch(() => jsonAnswer("{}"));
    const client = createClient({ baseUrl: "https://sync.example.com", token: TOKEN, fetch });
    expect(Object.keys(CLIENT_FUNCTIONS).toSorted()).toEqual(
      Object.keys(OPERATION_PATHS).toSorted(),
    );
    for (const [operation, name] of Object.entries(CLIENT_FUNCTIONS)) {
      // A read takes no argument here. A write takes an ID first; a create takes its body.
      const method = OPERATION_METHODS[operation as keyof typeof OPERATION_METHODS];
      const call = client[name] as (...args: unknown[]) => Promise<unknown>;
      await call(...(method === "GET" ? [] : [name === "createEvent" ? {} : "ID"]));
      const path = OPERATION_PATHS[operation as keyof typeof OPERATION_PATHS]
        .replace("{ruleId}", "ID")
        .replace("{eventId}", "ID");
      const request = requests.at(-1);
      expect(new URL(request?.url ?? "").pathname).toBe(`/api/v1${path}`);
      expect(request?.method).toBe(method);
    }
  });

  it("sends a write as JSON with its method, and encodes an ID in the path", async () => {
    const { fetch, requests } = fakeFetch(() => jsonAnswer("{}"));
    const client = createClient({ baseUrl: "https://sync.example.com", token: TOKEN, fetch });
    await client.updateEvent("AAMk/x=?", { title: "New" });
    await client.resumeRule("rule-1");
    const [update, resume] = requests;
    expect(update?.method).toBe("PATCH");
    expect(update?.url).toBe("https://sync.example.com/api/v1/events/AAMk%2Fx%3D%3F");
    expect(update?.headers.get("content-type")).toBe("application/json");
    expect(await update?.text()).toBe('{"title":"New"}');
    expect(resume?.method).toBe("POST");
    expect(resume?.headers.get("content-type")).toBeNull();
    expect(await resume?.text()).toBe("");
  });

  it("sends the token as a bearer token and follows no redirect", async () => {
    const { fetch, requests } = fakeFetch(() => jsonAnswer(ACCOUNTS));
    const client = createClient({
      baseUrl: "https://sync.example.com/",
      token: TOKEN,
      fetch,
      userAgent: "slotmirror-cli/test",
    });
    await client.listAccounts();
    const [request] = requests;
    expect(request?.url).toBe("https://sync.example.com/api/v1/accounts");
    expect(request?.method).toBe("GET");
    expect(request?.headers.get("authorization")).toBe(`Bearer ${TOKEN}`);
    expect(request?.headers.get("user-agent")).toBe("slotmirror-cli/test");
    expect(request?.redirect).toBe("manual");
  });

  it("ends the call at a redirect, so that the token goes nowhere else", async () => {
    const { fetch, requests } = fakeFetch(
      () =>
        new Response(null, { status: 301, headers: { location: "https://elsewhere.example/" } }),
    );
    const client = createClient({ baseUrl: "https://sync.example.com", token: TOKEN, fetch });
    expect(await client.listAccounts()).toEqual({
      ok: false,
      error: { kind: "redirect", status: 301, location: "https://elsewhere.example/" },
    });
    expect(requests).toHaveLength(1);
  });

  it("repeats a list parameter and leaves out a parameter without a value", async () => {
    const { fetch, requests } = fakeFetch(() => jsonAnswer("{}"));
    const client = createClient({ baseUrl: "https://sync.example.com", token: TOKEN, fetch });
    await client.listEvents({
      start: "2026-05-04",
      calendars: ["Work", "Home & Garden"],
      includeMirrors: true,
    });
    expect(requests[0]?.url).toBe(
      "https://sync.example.com/api/v1/events?start=2026-05-04&calendars=Work&calendars=Home+%26+Garden&includeMirrors=true",
    );
  });

  it("keeps the path of a deployment below a prefix", () => {
    expect(apiBaseUrl("https://example.com/slotmirror/?x=1#y").href).toBe(
      "https://example.com/slotmirror/api/v1",
    );
  });

  it("sends a token over https only, or over http to this machine", () => {
    expect(() => apiBaseUrl("http://sync.example.com")).toThrow(/https:\/\//);
    expect(() => apiBaseUrl("ftp://sync.example.com")).toThrow(/https:\/\//);
    expect(() => apiBaseUrl("https://user:pass@sync.example.com")).toThrow(/user name/);
    expect(() => apiBaseUrl("sync.example.com")).toThrow(/not a URL/);
    for (const host of ["localhost:8787", "127.0.0.1:8787", "[::1]:8787"]) {
      expect(apiBaseUrl(`http://${host}`).href).toBe(`http://${host}/api/v1`);
    }
  });

  it("allows plain http to the loopback host itself, not to a name that starts with it", () => {
    for (const address of [
      "http://localhost.evil.com",
      "http://127.0.0.1.nip.io",
      "http://localhost.",
    ]) {
      expect(() => apiBaseUrl(address), address).toThrow(/https:\/\//);
    }
    expect(() => apiBaseUrl("http://localhost@evil.com")).toThrow(/user name/);
    // The URL parser lowercases the host, so this is localhost.
    expect(apiBaseUrl("http://LOCALHOST:8787").href).toBe("http://localhost:8787/api/v1");
  });

  it("refuses a token that is not visible ASCII, without naming the token", () => {
    for (const token of [`${TOKEN}\nx`, `${TOKEN} x`, `${TOKEN}\u00e4`, `${TOKEN}\u0000`]) {
      let message = "";
      try {
        createClient({ baseUrl: "https://sync.example.com", token });
      } catch (error) {
        message = (error as Error).message;
      }
      expect(message).toMatch(/token/);
      expect(message).not.toContain(TOKEN);
    }
  });

  it("refuses a timeout that is not a number of milliseconds, before any call", () => {
    for (const timeoutMs of [-1, 1.5, 2 ** 31, 5e9, Number.NaN, Number.POSITIVE_INFINITY]) {
      expect(
        () => createClient({ baseUrl: "https://sync.example.com", token: TOKEN, timeoutMs }),
        String(timeoutMs),
      ).toThrow(/timeout must be a whole number of milliseconds from 0 to 2147483647/);
    }
    for (const timeoutMs of [0, 2 ** 31 - 1]) {
      expect(() =>
        createClient({ baseUrl: "https://sync.example.com", token: TOKEN, timeoutMs }),
      ).not.toThrow();
    }
  });

  it("returns the answer as data and as the body that the server sent", async () => {
    const body = '{"accounts":[{"id":"a"}],  "truncated":false}';
    const { fetch } = fakeFetch(() => jsonAnswer(body));
    const client = createClient({ baseUrl: "https://sync.example.com", token: TOKEN, fetch });
    const result = await client.listAccounts();
    expect(result).toEqual({ ok: true, data: { accounts: [{ id: "a" }], truncated: false }, body });
  });

  it("returns a problem of the error catalog with its code and Retry-After", async () => {
    const { fetch } = fakeFetch(() =>
      problemAnswer("limit", 429, "Daily limit reached.", { "retry-after": "3600" }),
    );
    const client = createClient({ baseUrl: "https://sync.example.com", token: TOKEN, fetch });
    const result = await client.getSyncStatus();
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.error).toMatchObject({
      kind: "problem",
      status: 429,
      problem: { code: "limit", detail: "Daily limit reached." },
      retryAfterSeconds: 3600,
    });
  });

  it("returns a problem with a code that this client does not know yet", async () => {
    const { fetch } = fakeFetch(() => problemAnswer("future_code", 409, "Something new."));
    const client = createClient({ baseUrl: "https://sync.example.com", token: TOKEN, fetch });
    const result = await client.listRules();
    expect(result.ok ? "ok" : result.error).toMatchObject({
      kind: "problem",
      status: 409,
      problem: { code: "future_code", detail: "Something new." },
    });
  });

  it("names an answer that is not the API's as unexpected", async () => {
    for (const answer of [
      new Response("<html>Not found</html>", {
        status: 404,
        headers: { "content-type": "text/html" },
      }),
      new Response('{"code":"limit","status":429}', {
        status: 429,
        headers: { "content-type": "application/problem+json" },
      }),
      jsonAnswer("not json"),
      jsonAnswer("null"),
    ]) {
      const { fetch } = fakeFetch(() => answer);
      const client = createClient({ baseUrl: "https://sync.example.com", token: TOKEN, fetch });
      const result = await client.listRules();
      expect(result.ok ? "ok" : result.error.kind).toBe("unexpected");
    }
  });

  it("returns a failed connection as a network error, without throwing", async () => {
    const { fetch } = fakeFetch(() => {
      throw new TypeError("fetch failed", { cause: new Error("getaddrinfo ENOTFOUND") });
    });
    const client = createClient({ baseUrl: "https://sync.example.com", token: TOKEN, fetch });
    expect(await client.listCalendars()).toEqual({
      ok: false,
      error: { kind: "network", message: "fetch failed: getaddrinfo ENOTFOUND" },
    });
  });

  it("gives up after the timeout", async () => {
    const fetch = (request: Request) =>
      new Promise<Response>((_, reject) => {
        request.signal.addEventListener("abort", () => reject(request.signal.reason));
      });
    const client = createClient({
      baseUrl: "https://sync.example.com",
      token: TOKEN,
      fetch,
      timeoutMs: 10,
    });
    expect(await client.listAccounts()).toEqual({
      ok: false,
      error: { kind: "network", message: "The call timed out." },
    });
  });
});
