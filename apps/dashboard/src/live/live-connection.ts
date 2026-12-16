import { io } from 'socket.io-client';
import { type Attempt, liveBatchSchema } from '../attempts/attempts-api.js';

/** The Socket.IO client events the dashboard reacts to. */
export type LiveEvent = 'connect' | 'disconnect' | 'connect_error';

/** The little of a Socket.IO client the dashboard uses. */
export interface LiveSocket {
  on(event: LiveEvent, listener: () => void): void;
  /**
   * Each batch of the tenant's new attempts, as the gateway pushes them. A
   * batch that does not parse is dropped, never handed on.
   */
  onAttempts(listener: (attempts: Attempt[]) => void): void;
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
    onAttempts(listener) {
      socket.on('attempts', (batch: unknown) => {
        // The feed is best effort: a batch this client cannot read is lost
        // like any other, and the log catches up through the API.
        const parsed = liveBatchSchema.safeParse(batch);
        if (parsed.success) {
          listener(parsed.data);
        } else {
          console.warn('Dropped a malformed attempts batch', parsed.error);
        }
      });
    },
    get active() {
      return socket.active;
    },
    close() {
      socket.close();
    },
  };
};
