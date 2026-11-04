/** SDK protocol ownership; Host supplies credential storage and user-interaction lifecycle. */
export { auth as authorizeMcp, UnauthorizedError as McpUnauthorizedError } from "@modelcontextprotocol/client";
export type { OAuthClientProvider as McpOAuthProvider, OAuthTokens as McpOAuthTokens, OAuthClientInformationMixed as McpOAuthClientInformation } from "@modelcontextprotocol/client";
