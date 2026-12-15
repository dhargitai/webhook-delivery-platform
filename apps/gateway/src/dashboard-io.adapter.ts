import type { INestApplicationContext } from '@nestjs/common';
import { IoAdapter } from '@nestjs/platform-socket.io';
import type { Server, ServerOptions } from 'socket.io';

/**
 * The Socket.IO adapter with CORS for the dashboard's origin only. Socket.IO
 * opens with HTTP long-polling by default, which CORS applies to (a WebSocket
 * is not subject to it). `@WebSocketGateway()` takes its options at decoration
 * time, before config exists, so the origin is added here instead.
 */
export class DashboardIoAdapter extends IoAdapter {
  constructor(
    app: INestApplicationContext,
    private readonly dashboardOrigin: string,
  ) {
    super(app);
  }

  override createIOServer(
    port: number | undefined,
    options?: ServerOptions,
  ): Server {
    // Nest always passes the gateway's options, an empty object at the
    // least; a server created without them would have no CORS.
    if (options === undefined) {
      throw new Error('the dashboard Socket.IO server needs its options');
    }
    // A list, not a string: the cors middleware then answers only an origin on
    // it, and another origin gets no Access-Control-Allow-Origin at all.
    return super.createIOServer(port, {
      ...options,
      cors: { origin: [this.dashboardOrigin] },
    });
  }
}
