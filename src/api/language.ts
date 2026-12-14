import { messagesFor, type Messages } from "../i18n";

/**
 * The messages of an API request: German if `Accept-Language` starts with "de", else English. The
 * API reads no language cookie and no `?lang=`: it runs before the language middleware.
 */
export function apiMessages(request: Request): Messages {
  return messagesFor(/^\s*de\b/i.test(request.headers.get("accept-language") ?? "") ? "de" : "en");
}
