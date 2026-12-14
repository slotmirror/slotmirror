// The public face of the API module: the operation catalog and the code that MCP and REST share.
export { authenticate, type Authenticated, type Credential } from "./authenticate";
export { callErrorText, ERROR_STATUS, type CallError, type ErrorCode } from "./errors";
export { invokeOperation } from "./invoke";
export { apiMessages } from "./language";
export { OPERATIONS, type Operation, type OperationName } from "./operations";
export { REST_BASE, restApi } from "./rest";
