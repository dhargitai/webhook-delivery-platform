import {
  EventIdGenerator,
  type NewReplay,
  type ReplayCreation,
  ReplayStore,
} from '@wdp/core';
import { EndpointNotFoundError, EventNotFoundError } from '@wdp/domain';
import { beforeEach, describe, expect, it } from 'vitest';
import { ReplaysService } from './replays.service.js';

class FakeReplayStore extends ReplayStore {
  readonly created: NewReplay[] = [];
  answer: ReplayCreation = 'created';

  async create(replay: NewReplay): Promise<ReplayCreation> {
    if (this.answer === 'created') this.created.push(replay);
    return this.answer;
  }
}

class FixedIds extends EventIdGenerator {
  next(): string {
    return '018f0000-0000-7000-8000-0000000000aa';
  }
}

describe('ReplaysService', () => {
  let store: FakeReplayStore;
  let service: ReplaysService;

  beforeEach(() => {
    store = new FakeReplayStore();
    service = new ReplaysService(store, new FixedIds());
  });

  it('stores a replay of the whole event under a new id and returns it', async () => {
    expect(await service.replay('tenant-a', 'event-1')).toBe(
      '018f0000-0000-7000-8000-0000000000aa',
    );

    expect(store.created).toEqual([
      {
        replayId: '018f0000-0000-7000-8000-0000000000aa',
        tenantId: 'tenant-a',
        eventId: 'event-1',
      },
    ]);
  });

  it('stores a replay narrowed to one endpoint', async () => {
    await service.replay('tenant-a', 'event-1', 'endpoint-1');

    expect(store.created[0]?.endpointId).toBe('endpoint-1');
  });

  it('fails with EventNotFoundError when the tenant has no such event', async () => {
    store.answer = 'event_not_found';

    await expect(service.replay('tenant-a', 'event-1')).rejects.toBeInstanceOf(
      EventNotFoundError,
    );
  });

  it('fails with EndpointNotFoundError when the tenant has no such endpoint', async () => {
    store.answer = 'endpoint_not_found';

    await expect(
      service.replay('tenant-a', 'event-1', 'endpoint-1'),
    ).rejects.toBeInstanceOf(EndpointNotFoundError);
  });
});
