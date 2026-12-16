import { type EventChannel, eventChannel, type Task } from 'redux-saga';
import { call, cancel, fork, put, select, take } from 'redux-saga/effects';
import { signedIn, signedOut } from '../auth/auth-slice.js';
import type { ConnectLive } from './live-connection.js';
import { type LiveStatus, liveStatusChanged } from './live-slice.js';

export interface LiveSagaOptions {
  connectLive: ConnectLive;
  gatewayUrl: string;
}

/** What the gateway connection reports, as the saga takes it. */
type LiveMessage = { kind: 'status'; status: LiveStatus };

/**
 * Holds the gateway connection open for as long as a session lasts: one
 * socket per session, opened with its token and closed on sign-out, which is
 * also what an expired token dispatches.
 */
export function* liveSaga({ connectLive, gatewayUrl }: LiveSagaOptions) {
  while (true) {
    const stored: string | undefined = yield select(
      (state: { auth: { session: { token: string } | null } }) =>
        state.auth.session?.token,
    );
    const token: string =
      stored ??
      ((yield take(signedIn)) as ReturnType<typeof signedIn>).payload.token;
    const connection: Task = yield fork(
      liveConnection,
      connectLive,
      gatewayUrl,
      token,
    );
    yield take(signedOut);
    // Cancelling runs the connection's `finally`, which closes the socket.
    yield cancel(connection);
  }
}

function* liveConnection(
  connectLive: ConnectLive,
  gatewayUrl: string,
  token: string,
) {
  yield put(liveStatusChanged('connecting'));
  const channel: EventChannel<LiveMessage> = yield call(
    liveChannel,
    connectLive,
    gatewayUrl,
    token,
  );
  try {
    while (true) {
      const message: LiveMessage = yield take(channel);
      yield put(liveStatusChanged(message.status));
    }
  } finally {
    channel.close();
  }
}

/** The socket's events as a channel; closing the channel closes the socket. */
function liveChannel(
  connectLive: ConnectLive,
  gatewayUrl: string,
  token: string,
): EventChannel<LiveMessage> {
  return eventChannel<LiveMessage>((emit) => {
    const socket = connectLive(gatewayUrl, token);
    const status = (value: LiveStatus) =>
      emit({ kind: 'status', status: value });
    socket.on('connect', () => status('connected'));
    socket.on('disconnect', () => status('disconnected'));
    // An error while the client is still active is retried; one that left it
    // inactive was the gateway refusing the handshake (a bad or expired token).
    socket.on('connect_error', () =>
      status(socket.active ? 'disconnected' : 'refused'),
    );
    return () => {
      socket.close();
    };
  });
}
