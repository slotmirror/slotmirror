import type { Credential } from "./api/authenticate";
import type { SignedInUser } from "./users";

export type AppEnv = {
  Bindings: Env;
  Variables: {
    user: SignedInUser | null;
    /** The bearer credential of an API request. Unset outside `/mcp`. */
    credential?: Credential;
    language: string;
    /** One more origin that a form on this page may submit to, for a redirect after the form. */
    formAction?: string;
  };
};
