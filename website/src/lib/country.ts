// Adds the visitor country to the PostHog event body. Used by website/worker.ts.
// Cloudflare derives the country from the IP address of the request. Only the two-letter code
// goes on: never a city, region, coordinates, ASN or the address itself. The Worker keeps the
// body in memory for this one step and stores nothing.

// A body above this size is forwarded unchanged. A normal batch is a few KB, and the limit keeps
// the parse inside the 10 ms CPU budget of the Workers Free plan.
export const MAX_BODY_BYTES = 64 * 1024;
const PROPERTY = "$geoip_country_code";
// Cloudflare uses "XX" for no data and "T1" for Tor. Neither is a country.
const COUNTRY = /^[A-Z]{2}$/;
// posthog-js flushes a few events per request. A larger batch is not from the site.
const MAX_EVENTS = 100;
const NOT_A_COUNTRY = new Set(["XX", "T1"]);

// posthog-js events nest a few levels. A deeper body is not from the site. Parsing and printing
// very deep JSON costs far more CPU than the Workers Free plan allows, so a linear scan rejects it
// before JSON.parse runs.
const MAX_DEPTH = 32;

function tooDeep(text: string): boolean {
  let depth = 0;
  let inString = false;
  for (let i = 0; i < text.length; i++) {
    const code = text.charCodeAt(i);
    if (inString) {
      if (code === 92) i++;
      else if (code === 34) inString = false;
    } else if (code === 34) {
      inString = true;
    } else if (code === 91 || code === 123) {
      if (++depth > MAX_DEPTH) return true;
    } else if (code === 93 || code === 125) {
      depth--;
    }
  }
  return false;
}

type Json = Record<string, unknown>;

function isObject(value: unknown): value is Json {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

// An event of posthog-js has a string name. Properties, if present, must be a plain object.
function isEvent(value: unknown): value is Json {
  return (
    isObject(value) &&
    typeof value.event === "string" &&
    (value.properties === undefined || isObject(value.properties))
  );
}

// posthog-js sends {api_key, batch: [event, ...], sent_at}. A single event object is accepted too.
// Returns the events, or undefined if the value has neither shape.
function eventsOf(value: unknown): Json[] | undefined {
  const list = isObject(value) && Array.isArray(value.batch) ? value.batch : [value];
  if (list.length === 0 || list.length > MAX_EVENTS || !list.every(isEvent)) return undefined;
  return list as Json[];
}

export function usableCountry(country: unknown): string | undefined {
  if (typeof country !== "string" || !COUNTRY.test(country) || NOT_A_COUNTRY.has(country)) {
    return undefined;
  }
  return country;
}

// Returns the new JSON text, or undefined if the body must go on unchanged.
export function addCountryToJson(text: string, country: unknown): string | undefined {
  const code = usableCountry(country);
  if (!code || tooDeep(text)) return undefined;
  try {
    const value: unknown = JSON.parse(text);
    const events = eventsOf(value);
    if (!events) return undefined;
    for (const event of events) {
      const properties = (event.properties ?? {}) as Json;
      properties[PROPERTY] = code;
      event.properties = properties;
    }
    return JSON.stringify(value);
  } catch {
    return undefined;
  }
}

const CHUNK = 0x8000;

function toBase64(text: string): string {
  const bytes = new TextEncoder().encode(text);
  let binary = "";
  for (let i = 0; i < bytes.length; i += CHUNK) {
    binary += String.fromCharCode.apply(null, bytes.subarray(i, i + CHUNK) as unknown as number[]);
  }
  return btoa(binary);
}

function fromBase64(text: string): string | undefined {
  try {
    const binary = atob(text);
    const bytes = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
    return new TextDecoder("utf-8", { fatal: true, ignoreBOM: false }).decode(bytes);
  } catch {
    return undefined;
  }
}

// posthog-js sends the last events of a page with sendBeacon, for example a click on a link that
// leaves the site. That body is plain Base64 of the JSON, and the URL carries compression=base64.
export function addCountryToBody(
  body: ArrayBuffer,
  country: unknown,
  base64: boolean,
): string | undefined {
  if (body.byteLength === 0 || body.byteLength > MAX_BODY_BYTES) return undefined;
  try {
    const text = new TextDecoder("utf-8", { fatal: true, ignoreBOM: false }).decode(body);
    if (base64) {
      const decoded = fromBase64(text.trim());
      if (decoded === undefined) return undefined;
      const changed = addCountryToJson(decoded, country);
      return changed === undefined ? undefined : toBase64(changed);
    }
    return addCountryToJson(text, country);
  } catch {
    return undefined;
  }
}
