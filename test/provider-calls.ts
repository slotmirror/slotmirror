import { vi } from "vitest";

/** One provider request as a test sees it: JSON bodies parsed, header names in lower case. */
export interface ProviderCall {
  method: string;
  url: string;
  headers: Record<string, string>;
  body: unknown;
}

/**
 * Replace `fetch` with `answer` and record every request. `providerFetch` passes a URL and an init
 * object; the body is the JSON text of a write, or absent.
 */
export function providerCalls(
  answer: (call: ProviderCall) => Response | Promise<Response>,
): ProviderCall[] {
  const calls: ProviderCall[] = [];
  vi.spyOn(globalThis, "fetch").mockImplementation(async (input, init) => {
    const text = typeof init?.body === "string" ? init.body : undefined;
    const call: ProviderCall = {
      method: init?.method ?? "GET",
      url: input instanceof Request ? input.url : String(input),
      headers: Object.fromEntries(new Headers(init?.headers).entries()),
      body: text === undefined ? undefined : JSON.parse(text),
    };
    calls.push(call);
    return answer(call);
  });
  return calls;
}
