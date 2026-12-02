import fc from "fast-check";
import { describe, expect, it } from "vitest";
import { base64url, fromBase64url, signPayload, verifyPayload } from "../src/session.ts";

// Warn-mode pilot: run by `pnpm test:property`, not by `pnpm test`. A failure prints the seed and
// the path; pass both to `fc.assert` as `seed` and `path` to replay the counterexample.
const SETTINGS = { seed: 20261201, numRuns: 150 };
const ALPHABET = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_";
const NOW = 1_700_000_000_000;

const secretArb = fc.string({ minLength: 1, maxLength: 40 });
const payloadArb = fc.record({
  exp: fc.integer({ min: NOW / 1000 + 1, max: 4_000_000_000 }),
  userId: fc.string({ unit: "grapheme", maxLength: 30 }),
  version: fc.option(fc.nat(), { nil: undefined }),
});

/** Another character of the alphabet than `value`. */
function otherChar(value: string, n: number): string {
  return (
    ALPHABET[(ALPHABET.indexOf(value) + 1 + (n % (ALPHABET.length - 1))) % ALPHABET.length] ?? value
  );
}

function replaceAt(text: string, index: number, replacement: string): string {
  return text.slice(0, index) + replacement + text.slice(index + 1);
}

function split(token: string): { body: string; signature: string } {
  const [body = "", signature = ""] = token.split(".");
  return { body, signature };
}

type Mutation = (token: string, n: number) => string;

/** Each mutation turns a signed token into a different string, or into the same one if it cannot. */
const MUTATIONS: Record<string, Mutation> = {
  "a changed byte in the signature": (token, n) => {
    const { body, signature } = split(token);
    const bytes = fromBase64url(signature);
    const index = n % bytes.length;
    bytes[index] = (bytes[index] ?? 0) ^ ((n % 255) + 1);
    return `${body}.${base64url(bytes)}`;
  },
  "a changed character in the body": (token, n) => {
    const { body, signature } = split(token);
    const index = n % body.length;
    return `${replaceAt(body, index, otherChar(body[index] ?? "A", n))}.${signature}`;
  },
  "the signature bytes with other unused bits": (token, n) => {
    const { body, signature } = split(token);
    const last = signature.length - 1;
    const group = ALPHABET.indexOf(signature[last] ?? "A") >> 2;
    return `${body}.${replaceAt(signature, last, ALPHABET[group * 4 + (n % 4)] ?? "A")}`;
  },
  "the signature in the standard alphabet": (token) => {
    const { body, signature } = split(token);
    return `${body}.${signature.replaceAll("-", "+").replaceAll("_", "/")}`;
  },
  "the signature with padding": (token, n) => `${token}${"=".repeat((n % 3) + 1)}`,
  "the signature with whitespace": (token, n) => {
    const start = token.indexOf(".") + 1;
    const index = start + (n % (token.length - start));
    return `${token.slice(0, index)}${[" ", "\n", "\t"][n % 3]}${token.slice(index)}`;
  },
  "an extra segment": (token, n) => `${token}.${base64url(Uint8Array.of(n % 256))}`,
  "a trailing dot": (token) => `${token}.`,
  "an empty body": (token) => token.slice(token.indexOf(".")),
  "an empty signature": (token) => token.slice(0, token.indexOf(".") + 1),
  "an empty segment between two dots": (token) => token.replace(".", ".."),
};

const mutationArb = fc.record({
  mutation: fc.constantFrom(...Object.entries(MUTATIONS)),
  n: fc.nat(),
});

describe("signed values (properties)", () => {
  it("verifies every signed payload to the same payload", async () => {
    await fc.assert(
      fc.asyncProperty(payloadArb, secretArb, async (payload, secret) => {
        const token = await signPayload(payload, secret);
        const verified = await verifyPayload<typeof payload>(token, secret, NOW);
        expect(verified).toEqual(JSON.parse(JSON.stringify(payload)));
      }),
      SETTINGS,
    );
  });

  it("refuses a signed value that is changed in one of the listed ways", async () => {
    await fc.assert(
      fc.asyncProperty(
        payloadArb,
        secretArb,
        mutationArb,
        async (payload, secret, { mutation: [name, mutate], n }) => {
          const token = await signPayload(payload, secret);
          const changed = mutate(token, n);
          fc.pre(changed !== token);
          expect(await verifyPayload(changed, secret, NOW), name).toBeNull();
        },
      ),
      SETTINGS,
    );
  });
});
