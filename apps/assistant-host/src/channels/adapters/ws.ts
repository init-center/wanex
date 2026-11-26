export const WS_READY_OPEN = 1;

export interface ChannelWebSocket {
  readonly readyState: number;
  binaryType?: string;
  send(data: string | Uint8Array): void;
  close(code?: number, reason?: string): void;
  addEventListener(type: "open", listener: () => void): void;
  addEventListener(type: "message", listener: (event: { readonly data: unknown }) => void): void;
  addEventListener(
    type: "close",
    listener: (event: { readonly code?: number; readonly reason?: string }) => void,
  ): void;
  addEventListener(type: "error", listener: (event: unknown) => void): void;
}

export type ChannelWebSocketFactory = (url: string) => ChannelWebSocket;

export function defaultWebSocketFactory(url: string): ChannelWebSocket {
  const WS = globalThis.WebSocket;
  if (typeof WS !== "function") {
    throw new Error("Node WebSocket runtime is unavailable.");
  }
  const socket = new WS(url);
  socket.binaryType = "arraybuffer";
  return socket as unknown as ChannelWebSocket;
}

export async function wsMessageToBytes(data: unknown): Promise<Uint8Array> {
  if (data instanceof Uint8Array) return data;
  if (data instanceof ArrayBuffer) return new Uint8Array(data);
  if (ArrayBuffer.isView(data)) {
    return new Uint8Array(data.buffer, data.byteOffset, data.byteLength);
  }
  if (typeof Blob !== "undefined" && data instanceof Blob) {
    return new Uint8Array(await data.arrayBuffer());
  }
  if (typeof data === "string") {
    return new TextEncoder().encode(data);
  }
  return new Uint8Array(0);
}

export async function wsMessageToText(data: unknown): Promise<string> {
  if (typeof data === "string") return data;
  const bytes = await wsMessageToBytes(data);
  return new TextDecoder().decode(bytes);
}
