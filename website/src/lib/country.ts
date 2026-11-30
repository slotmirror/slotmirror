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
const NOT_A_COUNTRY = new Set(["XX", "T1"]);

type Json = Record<string, unknown>;

function isObject(value: unknown): value is Json {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function tag(event: unknown, country: string): boolean {
  if (!isObject(event)) return false;
  const properties = isObject(event.properties) ? event.properties : {};
  properties[PROPERTY] = country;
  event.properties = properties;
  return true;
}

// posthog-js sends {api_key, batch: [event, ...], sent_at}. A bare event or an array of events
// is accepted too. Returns false if the value has none of these shapes.
function tagAll(value: unknown, country: string): boolean {
  if (Array.isArray(value)) return value.length > 0 && value.every((event) => tag(event, country));
  if (isObject(value) && Array.isArray(value.batch)) return tagAll(value.batch, country);
  return tag(value, country);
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
  if (!code) return undefined;
  let value: unknown;
  try {
    value = JSON.parse(text);
  } catch {
    return undefined;
  }
  return tagAll(value, code) ? JSON.stringify(value) : undefined;
}

function toBase64(text: string): string {
  let binary = "";
  for (const byte of new TextEncoder().encode(text)) binary += String.fromCharCode(byte);
  return btoa(binary);
}

function fromBase64(text: string): string | undefined {
  try {
    const binary = atob(text);
    return new TextDecoder("utf-8", { fatal: true, ignoreBOM: false }).decode(
      Uint8Array.from(binary, (char) => char.charCodeAt(0)),
    );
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
  let text: string | undefined;
  try {
    text = new TextDecoder("utf-8", { fatal: true, ignoreBOM: false }).decode(body);
  } catch {
    return undefined;
  }
  if (base64) {
    text = fromBase64(text.trim());
    if (text === undefined) return undefined;
    const changed = addCountryToJson(text, country);
    return changed === undefined ? undefined : toBase64(changed);
  }
  return addCountryToJson(text, country);
}
