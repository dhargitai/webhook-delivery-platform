import { attemptRoutingKey } from '@wdp/messaging';

/** The part of an amqplib channel the bindings need. */
export interface BindingChannel {
  bindQueue(queue: string, exchange: string, pattern: string): Promise<unknown>;
  unbindQueue(
    queue: string,
    exchange: string,
    pattern: string,
  ): Promise<unknown>;
}

export interface BindingTarget {
  /** The gateway's own queue. */
  queue: string;
  /** The attempts exchange. */
  exchange: string;
}

/**
 * Binds the gateway's queue to a tenant's attempts while at least one of that
 * tenant's dashboards is connected here, and only then: a gateway receives
 * the attempts of its own connected tenants, never the whole feed.
 *
 * Each tenant's joins and leaves run one after another, in call order, since
 * a bind and an unbind of one key racing at the broker could leave a watched
 * tenant unbound. Tenants do not wait for each other.
 */
export class TenantBindings {
  /** Sockets per tenant, for the tenants that are bound. */
  private readonly sockets = new Map<string, number>();
  /** The tail of each tenant's chain of operations; it never rejects. */
  private readonly chains = new Map<string, Promise<void>>();

  constructor(
    private readonly channel: BindingChannel,
    private readonly target: BindingTarget,
    private readonly onReleased: (tenantId: string) => void,
  ) {}

  /** Resolves once the tenant's attempts reach this gateway. */
  join(tenantId: string): Promise<void> {
    return this.inTurn(tenantId, async () => {
      const count = this.sockets.get(tenantId) ?? 0;
      if (count === 0) {
        // Counted only once bound, so a join after a failed bind tries again.
        await this.channel.bindQueue(
          this.target.queue,
          this.target.exchange,
          attemptRoutingKey(tenantId),
        );
      }
      this.sockets.set(tenantId, count + 1);
    });
  }

  /**
   * On the tenant's last socket, unbinds its attempts and reports it
   * released. Released even when the unbind fails: the binding left behind
   * only feeds a room nobody is in.
   */
  leave(tenantId: string): Promise<void> {
    return this.inTurn(tenantId, async () => {
      const count = this.sockets.get(tenantId) ?? 0;
      if (count > 1) {
        this.sockets.set(tenantId, count - 1);
        return;
      }
      // A leave without a join (a socket whose bind failed) has nothing to undo.
      if (count === 0) return;
      this.sockets.delete(tenantId);
      try {
        await this.channel.unbindQueue(
          this.target.queue,
          this.target.exchange,
          attemptRoutingKey(tenantId),
        );
      } finally {
        this.onReleased(tenantId);
      }
    });
  }

  /** Runs `operation` after the tenant's earlier ones have settled. */
  private inTurn(
    tenantId: string,
    operation: () => Promise<void>,
  ): Promise<void> {
    const previous = this.chains.get(tenantId) ?? Promise.resolve();
    const result = previous.then(operation);
    // The caller gets the failure; the chain goes on regardless.
    const tail = result.catch(() => undefined);
    this.chains.set(tenantId, tail);
    void tail.then(() => {
      if (this.chains.get(tenantId) === tail) this.chains.delete(tenantId);
    });
    return result;
  }
}
