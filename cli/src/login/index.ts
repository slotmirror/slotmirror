// The public face of `slotmirror login`: the commands, the stored sign-in and the ports that the
// Node entry fills. Everything here uses web APIs only; the adapters are in cli/src/node/.
export { browserCommand } from "./browser.ts";
export { KEYCHAIN_TIMEOUT_MS, macosKeychain, secretTool, SERVICE } from "./keychains.ts";
export { BLOB_LIMIT, windowsCredentialManager } from "./windows-credential-manager.ts";
export {
  DEFAULT_KEY,
  loginStore,
  type Found,
  type LoginStore,
  type StoredLogin,
  type WriteResult,
} from "./login-store.ts";
export {
  LockFailed,
  StoreDamaged,
  StoreFailed,
  StoreBlocked,
  StoreUnavailable,
  type BrowserOpener,
  type CallbackAnswer,
  type CallbackListener,
  type Lock,
  type ProcessResult,
  type ProcessRunner,
  type SecretStore,
} from "./ports.ts";
export {
  CALLBACK_PATH,
  isSessionCommand,
  LOGIN_TIMEOUT_MS,
  READ_SCOPES,
  requestedScopes,
  runSession,
  SESSION_COMMANDS,
  WRITE_SCOPES,
  type SessionOutput,
  type SessionPorts,
} from "./session.ts";
export {
  REFRESH_MARGIN_MS,
  storedLoginCredentials,
  type StoredCredentialsDependencies,
} from "./stored-credentials.ts";
