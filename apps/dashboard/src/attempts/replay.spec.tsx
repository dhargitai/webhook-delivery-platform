import { cleanup, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  logRows,
  problem,
  renderAt,
  storeSession,
  tenantWithLog,
} from '../testing/dashboard-harness.js';

const REPLAY_DELIVERY = 'Replay delivery';

/** A failed attempt of `shipping`'s delivery, as the worker logs one. */
const failed = (endpointId: string) => ({
  endpoint_id: endpointId,
  status: 'failure' as const,
  http_status: 503,
  error: 'http_error: HTTP 503',
});

describe('replaying from the delivery log', () => {
  beforeEach(() => {
    window.sessionStorage.clear();
    storeSession('tenant-a');
  });

  afterEach(() => {
    cleanup();
  });

  it('offers to replay a failed delivery, and not a delivered one', async () => {
    const { attempts, billing, shipping, fetch } = tenantWithLog();
    attempts.seed({ endpoint_id: billing.id });
    attempts.seed(failed(shipping.id));
    renderAt('/attempts', fetch);

    const [newest, oldest] = await logRows();
    if (newest === undefined || oldest === undefined) {
      throw new Error('expected two rows');
    }
    expect(
      within(newest).getByRole('button', { name: REPLAY_DELIVERY }),
    ).toBeDefined();
    expect(
      within(oldest).queryByRole('button', { name: REPLAY_DELIVERY }),
    ).toBeNull();
  });

  it("replays exactly the row's delivery: its event, to its endpoint", async () => {
    const { attempts, replays, billing, shipping, fetch } = tenantWithLog();
    const target = attempts.seed(failed(shipping.id));
    attempts.seed(failed(billing.id));
    renderAt('/attempts', fetch);

    const row = (await logRows()).find((r) =>
      within(r).queryByText(`Event ${target.event_id}`),
    );
    if (row === undefined) throw new Error('expected the target row');
    await userEvent.click(
      within(row).getByRole('button', { name: REPLAY_DELIVERY }),
    );

    expect(await screen.findByText('Replay queued')).toBeDefined();
    expect(replays.replays).toEqual([
      {
        tenantId: 'tenant-a',
        eventId: target.event_id,
        endpointId: shipping.id,
      },
    ]);
  });

  it('cannot replay the same delivery twice while its replay is on its way', async () => {
    const { attempts, replays, shipping, fetch } = tenantWithLog();
    attempts.seed(failed(shipping.id));
    renderAt('/attempts', fetch);
    const release = replays.hold();

    const [row] = await logRows();
    if (row === undefined) throw new Error('expected a row');
    const button = within(row).getByRole('button', { name: REPLAY_DELIVERY });
    await userEvent.click(button);

    await waitFor(() => expect(button).toHaveProperty('disabled', true));
    release();

    expect(await screen.findByText('Replay queued')).toBeDefined();
    await waitFor(() => expect(button).toHaveProperty('disabled', false));
    expect(replays.replays).toHaveLength(1);
  });

  it('replays a whole event, to its current subscribers, while the log shows that event', async () => {
    const { attempts, replays, shipping, fetch } = tenantWithLog();
    const target = attempts.seed(failed(shipping.id));
    renderAt(`/attempts?event_id=${target.event_id}`, fetch);

    await userEvent.click(
      await screen.findByRole('button', { name: 'Replay event' }),
    );

    expect(await screen.findByText('Replay queued')).toBeDefined();
    expect(replays.replays).toEqual([
      { tenantId: 'tenant-a', eventId: target.event_id },
    ]);
  });

  it('offers no event replay while the log is not narrowed to one event', async () => {
    const { attempts, shipping, fetch } = tenantWithLog();
    attempts.seed(failed(shipping.id));
    renderAt(`/attempts?endpoint_id=${shipping.id}`, fetch);

    await logRows();

    expect(screen.queryByRole('button', { name: 'Replay event' })).toBeNull();
  });

  it('shows why the API refused a replay', async () => {
    const { attempts, replays, shipping, fetch } = tenantWithLog();
    const target = attempts.seed(failed(shipping.id));
    replays.failNext(
      problem(404, 'Not Found', {
        detail: `Event ${target.event_id} not found`,
        code: 'EVENT_NOT_FOUND',
      }),
    );
    renderAt('/attempts', fetch);

    const [row] = await logRows();
    if (row === undefined) throw new Error('expected a row');
    await userEvent.click(
      within(row).getByRole('button', { name: REPLAY_DELIVERY }),
    );

    expect(
      await screen.findByText(`Event ${target.event_id} not found`),
    ).toBeDefined();
  });

  it('says how long to wait when the replay is rate limited', async () => {
    const { attempts, replays, shipping, fetch } = tenantWithLog();
    attempts.seed(failed(shipping.id));
    const limited = problem(429, 'Too Many Requests', {
      detail: 'Rate limit exceeded',
    });
    limited.headers.set('retry-after', '7');
    replays.failNext(limited);
    renderAt('/attempts', fetch);

    const [row] = await logRows();
    if (row === undefined) throw new Error('expected a row');
    await userEvent.click(
      within(row).getByRole('button', { name: REPLAY_DELIVERY }),
    );

    expect(
      await screen.findByText('Too many replays, try again in 7 s'),
    ).toBeDefined();
  });
});
