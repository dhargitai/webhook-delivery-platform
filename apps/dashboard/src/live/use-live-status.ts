import { useEffect, useState } from 'react';
import { useRuntime } from '../runtime-context.js';

export type LiveStatus =
  'connecting' | 'connected' | 'disconnected' | 'refused';

/**
 * Holds the gateway connection open while the component using it is mounted,
 * and reports how it stands. The connection closes on unmount, which is
 * what signing out or an expired token does to the shell.
 */
export function useLiveStatus(token: string): LiveStatus {
  const { config, connectLive } = useRuntime();
  const [status, setStatus] = useState<LiveStatus>('connecting');
  useEffect(() => {
    setStatus('connecting');
    const socket = connectLive(config.gatewayUrl, token);
    socket.on('connect', () => setStatus('connected'));
    socket.on('disconnect', () => setStatus('disconnected'));
    // An error while the client is still active is retried; one that left it
    // inactive was the gateway refusing the handshake (a bad or expired token).
    socket.on('connect_error', () =>
      setStatus(socket.active ? 'disconnected' : 'refused'),
    );
    return () => {
      socket.close();
    };
  }, [config.gatewayUrl, connectLive, token]);
  return status;
}
