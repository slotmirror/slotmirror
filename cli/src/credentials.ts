/**
 * Where the CLI finds the deployment and the token. Today only the environment; a store in the
 * system keychain (`slotmirror login`) is a second implementation of the same interface.
 */
export interface Credentials {
  url?: string;
  token?: string;
}

export interface CredentialStore {
  read(): Promise<Credentials>;
}

export const URL_VARIABLE = "SLOTMIRROR_URL";
export const TOKEN_VARIABLE = "SLOTMIRROR_TOKEN";

/** `SLOTMIRROR_URL` and `SLOTMIRROR_TOKEN`. An empty variable counts as not set. */
export function environmentCredentials(
  env: Readonly<Record<string, string | undefined>>,
): CredentialStore {
  return {
    read: () => {
      const url = env[URL_VARIABLE]?.trim();
      const token = env[TOKEN_VARIABLE]?.trim();
      return Promise.resolve({ ...(url ? { url } : {}), ...(token ? { token } : {}) });
    },
  };
}
