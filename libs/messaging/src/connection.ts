import {
  type ChannelModel,
  type Channel,
  type ConfirmChannel,
  connect,
} from 'amqplib';

/**
 * One broker connection. An unhandled `error` event would crash the process
 * (or, for a channel error, silently kill just that channel), so the caller
 * must say what happens to errors up front.
 */
export class BrokerConnection {
  private closed = false;
  private closing = false;

  private constructor(
    private readonly model: ChannelModel,
    private readonly onError: (error: Error) => void,
    onLost: (error?: Error) => void,
  ) {
    // amqplib emits `close` however the connection ends: closed by us, by
    // the broker, or dropped with the network. Only the last two are a loss.
    model.on('close', (error?: Error) => {
      this.closed = true;
      if (!this.closing) onLost(error);
    });
  }

  /**
   * `onLost` hears of a connection that ended without our `close()`: the
   * broker went away or the network dropped. Nothing reconnects, so a service
   * cannot carry on with it; its channels and consumers are gone too.
   */
  static async connect(
    url: string,
    onError: (error: Error) => void,
    onLost: (error?: Error) => void = () => undefined,
  ): Promise<BrokerConnection> {
    const model = await connect(url);
    model.on('error', onError);
    return new BrokerConnection(model, onError, onLost);
  }

  async createChannel(): Promise<Channel> {
    const channel = await this.model.createChannel();
    channel.on('error', this.onError);
    return channel;
  }

  async createConfirmChannel(): Promise<ConfirmChannel> {
    const channel = await this.model.createConfirmChannel();
    channel.on('error', this.onError);
    return channel;
  }

  async close(): Promise<void> {
    // amqplib refuses to close a connection that is already closed, and one
    // that dropped has nothing left to release.
    if (this.closed) return;
    this.closing = true;
    await this.model.close();
  }
}
