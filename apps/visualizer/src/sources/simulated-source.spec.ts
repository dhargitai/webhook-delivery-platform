import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { VizEvent } from '../contract/viz-event.js';
import { openSimulatedSource } from './simulated-source.js';

/** The page's end of a worker; jsdom has none. */
class FakeWorker extends EventTarget {
  static opened: FakeWorker[] = [];
  readonly received: unknown[] = [];
  terminated = false;

  constructor() {
    super();
    FakeWorker.opened.push(this);
  }

  postMessage(message: unknown): void {
    this.received.push(message);
  }

  terminate(): void {
    this.terminated = true;
  }

  sends(batch: VizEvent[]): void {
    this.dispatchEvent(new MessageEvent('message', { data: batch }));
  }
}

const EVENT: VizEvent = {
  v: 1,
  seq: 1,
  at: 10,
  type: 'event.published',
  eventId: 'evt-1',
  tenantId: 'bakery',
  eventType: 'order.paid',
};

describe('openSimulatedSource', () => {
  beforeEach(() => {
    FakeWorker.opened = [];
    vi.stubGlobal('Worker', FakeWorker);
  });
  afterEach(() => vi.unstubAllGlobals());

  function open() {
    const source = openSimulatedSource({ seed: 7, timeScale: 2_000 });
    const [worker] = FakeWorker.opened;
    if (worker === undefined) throw new Error('no worker was opened');
    return { source, worker };
  }

  it('tells the worker which story to play before any command', () => {
    const { source, worker } = open();

    source.send({ type: 'setSpeed', speed: 0 });

    expect(worker.received).toEqual([
      { type: 'start', seed: 7, timeScale: 2_000 },
      { type: 'setSpeed', speed: 0 },
    ]);
  });

  it('hands each batch to every listener until it unsubscribes', () => {
    const { source, worker } = open();
    const first: VizEvent[][] = [];
    const second: VizEvent[][] = [];
    const unsubscribe = source.subscribe((batch) => first.push(batch));
    source.subscribe((batch) => second.push(batch));

    worker.sends([EVENT]);
    unsubscribe();
    worker.sends([EVENT]);

    expect(first).toEqual([[EVENT]]);
    expect(second).toEqual([[EVENT], [EVENT]]);
  });

  it('stops the worker when closed', () => {
    const { source, worker } = open();
    expect(worker.terminated).toBe(false);

    source.close();

    expect(worker.terminated).toBe(true);
  });
});
