import { safeCode } from "../error-fields";
import { parseProviderErrorMessage } from "../sync/throttle";
import { TokenError } from "./oauth-token";

/** A calendar API refused a request. Graph and Google errors share this shape. */
export class ProviderApiError extends Error {
  constructor(
    readonly provider: "graph" | "google",
    readonly status: number,
    message: string,
    /** From `Retry-After`, on throttled responses. */
    readonly retryAfterMs?: number,
    /** The provider's error code, e.g. "ApplicationThrottled" or "rateLimitExceeded". */
    readonly reason?: string,
  ) {
    super(message);
  }
}

function withReason(code: string, reason: string | undefined): string {
  return reason ? `${code}_${reason}` : code;
}

/**
 * A short code for an error of a provider, safe to store: no response bodies, no event content.
 * Undefined if the error does not come from a provider. A provider error that crossed a Durable
 * Object boundary is a plain `Error` that keeps only its message, and gets the code it had before.
 */
export function providerErrorCode(error: unknown): string | undefined {
  if (error instanceof TokenError) {
    // The code comes from the token endpoint; only a plain code goes into a log or the audit log.
    return `token_${/^[a-z0-9_]{1,64}$/i.test(error.code) ? error.code : "unknown_error"}`;
  }
  if (error instanceof ProviderApiError) {
    return withReason(`${error.provider}_${error.status}`, error.reason);
  }
  if (!(error instanceof Error) || error.name !== "Error") return undefined;
  // A TokenError that crossed the boundary: its message is its code.
  const code = safeCode(error);
  if (code && error.message.startsWith(code)) return `token_${code}`;
  const crossed = parseProviderErrorMessage(error.message);
  if (crossed) {
    return withReason(`${crossed.provider.toLowerCase()}_${crossed.status}`, crossed.reason);
  }
  return undefined;
}
