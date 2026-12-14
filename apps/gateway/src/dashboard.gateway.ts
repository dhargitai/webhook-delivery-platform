import { Logger } from '@nestjs/common';
import {
  type OnGatewayConnection,
  type OnGatewayDisconnect,
  type OnGatewayInit,
  WebSocketGateway,
} from '@nestjs/websockets';
import { type AttemptView, DashboardTokens } from '@wdp/core';
import type { Server, Socket } from 'socket.io';
import { AttemptFeed } from './attempt-feed.js';
import { tenantRoom } from './tenant-room.js';

/** What the handshake middleware stores on an admitted socket. */
interface SocketData {
  tenantId: string;
}

/** What the gateway pushes to a dashboard. */
interface ServerToClientEvents {
  /** A batch of the tenant's newly logged attempts, as `GET /v1/attempts` gives them. */
  attempts: (attempts: AttemptView[]) => void;
}

type DashboardServer = Server<
  Record<string, never>,
  ServerToClientEvents,
  Record<string, never>,
  SocketData
>;

type DashboardSocket = Socket<
  Record<string, never>,
  ServerToClientEvents,
  Record<string, never>,
  SocketData
>;

/**
 * The dashboard's Socket.IO endpoint, on the HTTP port (`/socket.io/`). A
 * connection needs a valid dashboard token in its handshake (`auth.token`)
 * and joins only its token's tenant room: the tenant comes from the signed
 * claim, never from anything the client sends. The room is pushed its tenant's
 * live attempts, in batches.
 */
@WebSocketGateway()
export class DashboardGateway
  implements OnGatewayInit, OnGatewayConnection, OnGatewayDisconnect
{
  private readonly logger = new Logger(DashboardGateway.name);

  private socketServer: DashboardServer | null = null;

  constructor(
    private readonly tokens: DashboardTokens,
    private readonly feed: AttemptFeed,
  ) {}

  /** The Socket.IO server, once Nest has started it. */
  get server(): DashboardServer {
    if (this.socketServer === null) {
      throw new Error('the dashboard gateway has not been initialised');
    }
    return this.socketServer;
  }

  afterInit(server: DashboardServer): void {
    this.socketServer = server;
    // Ends when the feed shuts down and completes its stream.
    this.feed.batches$.subscribe(({ tenantId, attempts }) => {
      server.to(tenantRoom(tenantId)).emit('attempts', attempts);
    });
    // Connection middleware, not handleConnection: it runs before the socket
    // is admitted, so a refused client never gets a connected socket.
    server.use((socket: DashboardSocket, next) => {
      this.admit(socket).then(
        (admitted) => next(admitted ? undefined : new Error('unauthorized')),
        (error: unknown) => {
          // verify() never rejects; this keeps a future change from hanging
          // the handshake.
          this.logger.error('socket handshake failed', { error });
          next(new Error('unauthorized'));
        },
      );
    });
  }

  /** Verifies the handshake's token and records its tenant on the socket. */
  private async admit(socket: DashboardSocket): Promise<boolean> {
    const token: unknown = socket.handshake.auth.token;
    if (typeof token !== 'string') {
      return false;
    }
    const claims = await this.tokens.verify(token);
    if (claims === null) {
      return false;
    }
    socket.data.tenantId = claims.tenantId;
    return true;
  }

  async handleConnection(socket: DashboardSocket): Promise<void> {
    const { tenantId } = socket.data;
    await socket.join(tenantRoom(tenantId));
    try {
      await this.feed.join(tenantId);
    } catch (error) {
      // Best effort: the dashboard stays connected without the live view and
      // still pages through GET /v1/attempts.
      this.logger.warn('live attempt feed unavailable for a dashboard', {
        tenant_id: tenantId,
        error: error instanceof Error ? error.message : String(error),
      });
    }
  }

  async handleDisconnect(socket: DashboardSocket): Promise<void> {
    const { tenantId } = socket.data;
    try {
      await this.feed.leave(tenantId);
    } catch (error) {
      // The binding left behind only feeds a room with nobody in it.
      this.logger.warn('could not stop the live attempt feed of a tenant', {
        tenant_id: tenantId,
        error: error instanceof Error ? error.message : String(error),
      });
    }
  }
}
