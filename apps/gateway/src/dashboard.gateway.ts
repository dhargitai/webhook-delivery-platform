import { Logger } from '@nestjs/common';
import {
  type OnGatewayConnection,
  type OnGatewayInit,
  WebSocketGateway,
} from '@nestjs/websockets';
import { DashboardTokens } from '@wdp/core';
import type { Server, Socket } from 'socket.io';
import { tenantRoom } from './tenant-room.js';

/** What the handshake middleware stores on an admitted socket. */
interface SocketData {
  tenantId: string;
}

type DashboardSocket = Socket<
  Record<string, never>,
  Record<string, never>,
  Record<string, never>,
  SocketData
>;

/**
 * The dashboard's Socket.IO endpoint, on the HTTP port (`/socket.io/`). A
 * connection needs a valid dashboard token in its handshake (`auth.token`)
 * and joins only its token's tenant room: the tenant comes from the signed
 * claim, never from anything the client sends.
 */
@WebSocketGateway()
export class DashboardGateway implements OnGatewayInit, OnGatewayConnection {
  private readonly logger = new Logger(DashboardGateway.name);

  private socketServer: Server | null = null;

  constructor(private readonly tokens: DashboardTokens) {}

  /** The Socket.IO server, once Nest has started it. */
  get server(): Server {
    if (this.socketServer === null) {
      throw new Error('the dashboard gateway has not been initialised');
    }
    return this.socketServer;
  }

  afterInit(server: Server): void {
    this.socketServer = server;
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
    await socket.join(tenantRoom(socket.data.tenantId));
  }
}
