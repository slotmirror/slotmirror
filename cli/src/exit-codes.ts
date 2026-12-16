import type { ErrorCode } from "./client/index.ts";

/**
 * The exit codes of the CLI. A script tells the cases apart without parsing text. Each code of the
 * API's error catalog has its own exit code; the type makes a new catalog code fail the typecheck
 * until it has one. Exit codes are part of the contract: add codes, never change one.
 */
export const EXIT = {
  ok: 0,
  /** An answer that is not the REST API's, a redirect, or a fault of the CLI. */
  unexpected: 1,
  /** A wrong command, option or address, or a missing SLOTMIRROR_URL. */
  usage: 2,
  /** No answer: the address did not resolve, refused the connection or timed out. */
  network: 11,
  /** An API error with a code that this version of the CLI does not know yet. */
  unknownProblem: 12,
  /** `login` did not finish: refused in the browser, timed out, or a wrong answer came back. */
  signIn: 14,
  /** The keychain or the credentials file could not be read or written. */
  store: 15,
} as const;

export const PROBLEM_EXIT: Readonly<Record<ErrorCode, number>> = {
  invalid_arguments: 3,
  unauthorized: 4,
  forbidden: 5,
  not_found: 6,
  method_not_allowed: 7,
  conflict: 13,
  limit: 8,
  failed: 9,
  not_ready: 10,
};
