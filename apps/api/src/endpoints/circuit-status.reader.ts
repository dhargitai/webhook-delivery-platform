import type { CircuitBreaker, CircuitStatus } from '@wdp/core';

/** Reads an endpoint's circuit, or rejects when it cannot. */
export abstract class CircuitStatusReader {
  abstract status(endpointId: string): Promise<CircuitStatus>;
}

/** The part of the breaker a reader needs. */
export type CircuitStatusSource = Pick<CircuitBreaker, 'status'>;

/** How long a status read may take before it counts as unavailable. */
export const CIRCUIT_STATUS_TIMEOUT_MS = 2_000;

/**
 * Reads the breaker's state in Redis, within a deadline. The API's Redis
 * client queues commands while it reconnects, holding each through about 20
 * attempts, so during an outage a read would otherwise keep the request
 * waiting for many seconds before failing. The client's options are shared
 * with ingest and stay as they are.
 */
export class RedisCircuitStatusReader extends CircuitStatusReader {
  constructor(
    private readonly breaker: CircuitStatusSource,
    private readonly timeoutMs: number = CIRCUIT_STATUS_TIMEOUT_MS,
  ) {
    super();
  }

  async status(endpointId: string): Promise<CircuitStatus> {
    let timer: NodeJS.Timeout | undefined;
    const deadline = new Promise<never>((_, reject) => {
      timer = setTimeout(
        () =>
          reject(
            new Error(
              `circuit status read timed out after ${this.timeoutMs} ms`,
            ),
          ),
        this.timeoutMs,
      );
    });
    try {
      return await Promise.race([this.breaker.status(endpointId), deadline]);
    } finally {
      clearTimeout(timer);
    }
  }
}
