import { getMessageSignature } from "./auth";
import { WebsocketClient as SharedWebsocketClient } from "@tail-browser-mcp/common/websocket-client";
import type { ChromeServerMessageRequest } from "@tail-browser-mcp/common/server-messages";

export type WebsocketClient = SharedWebsocketClient<ChromeServerMessageRequest>;

export function createWebsocketClient(
  wsUrl: string,
  browserId: string,
  secret: string,
  label?: string,
  browserType?: string
): WebsocketClient {
  return new SharedWebsocketClient<ChromeServerMessageRequest>(
    wsUrl,
    secret,
    getMessageSignature,
    undefined,
    browserId,
    label,
    browserType
  );
}
