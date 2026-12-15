import { io } from 'socket.io-client';

/** The Socket.IO client events the dashboard reacts to. */
export type LiveEvent = 'connect' | 'disconnect' | 'connect_error';

/** The little of a Socket.IO client the dashboard uses. */
export interface LiveSocket {
  on(event: LiveEvent, listener: () => void): void;
  /**
   * Whether the client still connects, or will reconnect. A handshake the
   * server refused is not retried, so it turns false.
   */
  readonly active: boolean;
  close(): void;
}

/** Opens the gateway connection of a signed-in dashboard. */
export type ConnectLive = (url: string, token: string) => LiveSocket;

/**
 * The real connection. The token goes in the handshake's `auth`, where the
 * gateway reads it (never the query string, which ends up in access logs).
 */
export const connectLive: ConnectLive = (url, token) => {
  const socket = io(url, { auth: { token } });
  return {
    on(event, listener) {
      socket.on(event, () => listener());
    },
    get active() {
      return socket.active;
    },
    close() {
      socket.close();
    },
  };
};
