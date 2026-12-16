/**
 * Where the CLI finds the deployment and the token: the environment first, then the sign-in that
 * `slotmirror login` stored. Scripts, CI and agents set the environment and never touch a store.
 */
export interface Credentials {
  url?: string;
  token?: string;
  /** Where the token came from, so that a refusal can name the fix. */
  source?: "environment" | "login";
  /** True if the keychain could not be read, so that a sign-in may sit there unseen. */
  keychainSkipped?: true;
}

export interface CredentialStore {
  /** Rejects with `CredentialError` if a stored sign-in cannot be used. */
  read(): Promise<Credentials>;
}

/** A stored sign-in that cannot be used. The CLI prints the message and exits with the code. */
export class CredentialError extends Error {
  readonly exitCode: number;

  constructor(message: string, exitCode: number) {
    super(message);
    this.exitCode = exitCode;
  }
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
      return Promise.resolve({
        ...(url ? { url } : {}),
        ...(token ? { token, source: "environment" as const } : {}),
      });
    },
  };
}

/**
 * The environment, and without `SLOTMIRROR_TOKEN` the stored sign-in: the one of the origin of
 * `SLOTMIRROR_URL` if it is set, else the one of the last `slotmirror login`.
 */
export function credentialsInOrder(
  environment: CredentialStore,
  storedLogin: (origin: string | undefined) => Promise<Credentials>,
): CredentialStore {
  return {
    async read() {
      const set = await environment.read();
      if (set.token) return set;
      let origin: string | undefined;
      if (set.url) {
        try {
          origin = new URL(set.url).origin;
        } catch {
          origin = "null";
        }
        if (origin === "null") {
          // A wrong SLOTMIRROR_URL is reported by the command, with the address it holds.
          return set;
        }
      }
      const stored = await storedLogin(origin);
      if (stored.token) return stored;
      return stored.keychainSkipped ? { ...set, keychainSkipped: true } : set;
    },
  };
}
