import type { Fetch } from "../src/client/index.ts";

export const TOKEN = "sm_pat_test-token-never-printed";

/** A transport that answers from a handler and keeps every request. */
export function fakeFetch(handler: (request: Request) => Response | Promise<Response>) {
  const requests: Request[] = [];
  const fetch: Fetch = async (request) => {
    requests.push(request);
    return handler(request);
  };
  return { fetch, requests };
}

export function jsonAnswer(body: string, status = 200): Response {
  return new Response(body, { status, headers: { "content-type": "application/json" } });
}

export function problemAnswer(
  code: string,
  status: number,
  detail: string,
  headers: Record<string, string> = {},
): Response {
  const body = JSON.stringify({ type: "about:blank", title: "x", status, code, detail });
  return new Response(body, {
    status,
    headers: { "content-type": "application/problem+json", ...headers },
  });
}
