import { beforeEach, describe, expect, it } from 'vitest';
import { type BindingChannel, TenantBindings } from './tenant-bindings.js';

/**
 * Records every bind and unbind, in order. A call can be held open, like a
 * slow broker, or made to fail.
 */
class FakeBindingChannel implements BindingChannel {
  readonly calls: string[] = [];
  failNext?: Error;
  private held?: Promise<void>;
  release?: () => void;

  /** The next call stays pending until `release` is called. */
  holdNext(): void {
    this.held = new Promise<void>((resolve) => {
      this.release = resolve;
    });
  }

  async bindQueue(queue: string, exchange: string, pattern: string) {
    await this.call(`bind ${queue} ${exchange} ${pattern}`);
  }

  async unbindQueue(queue: string, exchange: string, pattern: string) {
    await this.call(`unbind ${queue} ${exchange} ${pattern}`);
  }

  private async call(description: string): Promise<void> {
    const held = this.held;
    this.held = undefined;
    const failure = this.failNext;
    this.failNext = undefined;
    await held;
    if (failure) throw failure;
    this.calls.push(description);
  }
}

describe('TenantBindings', () => {
  let channel: FakeBindingChannel;
  let released: string[];
  let bindings: TenantBindings;

  const bind = (tenantId: string) =>
    `bind q1 t1.attempts tenant.${tenantId}.attempt`;
  const unbind = (tenantId: string) =>
    `unbind q1 t1.attempts tenant.${tenantId}.attempt`;

  beforeEach(() => {
    channel = new FakeBindingChannel();
    released = [];
    bindings = new TenantBindings(
      channel,
      { queue: 'q1', exchange: 't1.attempts' },
      (tenantId) => released.push(tenantId),
    );
  });

  it("binds a tenant's routing key once for all its sockets", async () => {
    await bindings.join('a');
    await bindings.join('a');

    expect(channel.calls).toEqual([bind('a')]);
  });

  it('keeps the binding until the last socket leaves, then unbinds and releases once', async () => {
    await bindings.join('a');
    await bindings.join('a');

    await bindings.leave('a');
    expect(channel.calls).toEqual([bind('a')]);
    expect(released).toEqual([]);

    await bindings.leave('a');
    expect(channel.calls).toEqual([bind('a'), unbind('a')]);
    expect(released).toEqual(['a']);
  });

  it("keeps one tenant's binding when another's last socket leaves", async () => {
    await bindings.join('a');
    await bindings.join('b');

    await bindings.leave('b');

    expect(channel.calls).toEqual([bind('a'), bind('b'), unbind('b')]);
    expect(released).toEqual(['b']);
  });

  it('ends bound when a join overlaps the unbind of the last leave', async () => {
    await bindings.join('a');
    channel.holdNext();

    const leaving = bindings.leave('a');
    const joining = bindings.join('a');
    // Both have had their turn to run before the unbind finishes, so a join
    // that did not wait for it would bind first.
    await new Promise((resolve) => setTimeout(resolve, 0));
    channel.release?.();
    await Promise.all([leaving, joining]);

    expect(channel.calls).toEqual([bind('a'), unbind('a'), bind('a')]);
  });

  it('rejects a join whose bind fails, and binds again on the next join', async () => {
    channel.failNext = new Error('channel closed');

    await expect(bindings.join('a')).rejects.toThrow('channel closed');
    await bindings.join('a');

    expect(channel.calls).toEqual([bind('a')]);
  });

  it('rejects a leave whose unbind fails, and still releases the tenant', async () => {
    await bindings.join('a');
    channel.failNext = new Error('channel closed');

    await expect(bindings.leave('a')).rejects.toThrow('channel closed');

    expect(released).toEqual(['a']);
    await bindings.join('a');
    expect(channel.calls).toEqual([bind('a'), bind('a')]);
  });
});
