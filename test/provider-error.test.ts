import { describe, expect, it } from "vitest";
import { GoogleApiError } from "../src/providers/google-calendar";
import { GraphError } from "../src/providers/graph-calendar";
import { TokenError } from "../src/providers/oauth-token";
import { ProviderApiError, providerErrorCode } from "../src/providers/provider-error";

describe("providerErrorCode", () => {
  it("names a Graph error by status and reason", () => {
    expect(
      providerErrorCode(new GraphError(429, "Graph $batch failed: 429", 5000, "Throttled")),
    ).toBe("graph_429_Throttled");
    expect(providerErrorCode(new GraphError(500, "Graph calendar view failed: 500"))).toBe(
      "graph_500",
    );
  });

  it("names a Google error by status and reason", () => {
    expect(
      providerErrorCode(new GoogleApiError(403, "failed", undefined, "rateLimitExceeded")),
    ).toBe("google_403_rateLimitExceeded");
    expect(providerErrorCode(new GoogleApiError(404, "Google event get failed: 404"))).toBe(
      "google_404",
    );
  });

  it("makes both calendar errors one shared type", () => {
    expect(new GraphError(500, "x")).toBeInstanceOf(ProviderApiError);
    expect(new GoogleApiError(500, "x")).toBeInstanceOf(ProviderApiError);
  });

  it("keeps only a plain code of a token error", () => {
    expect(providerErrorCode(new TokenError("invalid_grant"))).toBe("token_invalid_grant");
    expect(providerErrorCode(new TokenError("bad code with alice@corp.example"))).toBe(
      "token_unknown_error",
    );
  });

  it("gives an error that crossed the Durable Object boundary the code it had before", () => {
    const token = Object.assign(new Error("invalid_grant"), { code: "invalid_grant" });
    expect(providerErrorCode(token)).toBe("token_invalid_grant");
    expect(providerErrorCode(new Error("Graph calendar view failed: 403 ErrorAccessDenied"))).toBe(
      "graph_403_ErrorAccessDenied",
    );
    expect(providerErrorCode(new Error("Google event list failed: 410"))).toBe("google_410");
  });

  it("returns undefined for an error that is not from a provider", () => {
    expect(providerErrorCode(new Error("Account has no tokens"))).toBeUndefined();
    expect(providerErrorCode(new SyntaxError("Graph x failed: 403"))).toBeUndefined();
    expect(providerErrorCode("text")).toBeUndefined();
  });
});
