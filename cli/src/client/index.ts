// The public face of the REST client: the later SDK. The CLI imports only from here.
export type * from "./api.gen.ts";
export { ERROR_CODES, OPERATION_METHODS, OPERATION_PATHS } from "./api.gen.ts";
export {
  API_BASE_PATH,
  apiBaseUrl,
  CLIENT_FUNCTIONS,
  createClient,
  isErrorCode,
  isTokenText,
  type ApiError,
  type ApiProblem,
  type ClientOptions,
  type ErrorCode,
  type Fetch,
  type Result,
  type SlotmirrorClient,
} from "./client.ts";
