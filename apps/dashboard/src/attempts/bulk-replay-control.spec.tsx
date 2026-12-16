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

const REPLAY_FAILED = 'Replay failed deliveries';

/** A failed attempt to `endpointId`, of its own delivery and event. */
const failed = (endpointId: string) => ({
  endpoint_id: endpointId,
  status: 'failure' as const,
  http_status: 503,
  error: 'http_error: HTTP 503',
});

/** Opens the confirm dialog from the log at `path`. */
async function openConfirm() {
  await logRows();
  await userEvent.click(screen.getByRole('button', { name: REPLAY_FAILED }));
  return screen.findByRole('dialog', { name: 'Replay failed deliveries?' });
}

describe('the bulk replay in the delivery log', () => {
  beforeEach(() => {
    window.sessionStorage.clear();
    storeSession('tenant-a');
  });

  afterEach(() => {
    cleanup();
  });

  it('asks first, naming what it takes, its limit and the risk to deliveries still retrying', async () => {
    const { attempts, replays, shipping, fetch } = tenantWithLog();
    attempts.seed(failed(shipping.id));
    renderAt(`/attempts?endpoint_id=${shipping.id}`, fetch);

    const dialog = within(await openConfirm());

    expect(
      dialog.getByText(/https:\/\/hooks\.acme\.test\/shipping/),
    ).toBeDefined();
    expect(dialog.getByText(/every event/)).toBeDefined();
    expect(dialog.getByText(/at most 500/)).toBeDefined();
    expect(dialog.getByText(/still being retried/)).toBeDefined();
    await userEvent.click(dialog.getByRole('button', { name: 'Cancel' }));

    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(replays.replays).toEqual([]);
  });

  it('replays the failed deliveries once confirmed, and says how many', async () => {
    const { attempts, replays, billing, shipping, fetch } = tenantWithLog();
    attempts.seed(failed(billing.id));
    attempts.seed(failed(shipping.id));
    renderAt('/attempts', fetch);

    const dialog = within(await openConfirm());
    await userEvent.click(dialog.getByRole('button', { name: 'Replay' }));

    expect(
      await screen.findByText('Replayed 2 failed deliveries'),
    ).toBeDefined();
    expect(replays.replays).toHaveLength(2);
  });

  it("replays only what the address's filters show", async () => {
    const { attempts, replays, billing, shipping, fetch } = tenantWithLog();
    attempts.seed(failed(billing.id));
    const target = attempts.seed(failed(shipping.id));
    attempts.seed(failed(shipping.id));
    renderAt(
      `/attempts?endpoint_id=${shipping.id}&event_id=${target.event_id}`,
      fetch,
    );

    const dialog = within(await openConfirm());
    await userEvent.click(dialog.getByRole('button', { name: 'Replay' }));

    expect(await screen.findByText('Replayed 1 failed delivery')).toBeDefined();
    expect(replays.replays).toEqual([
      {
        tenantId: 'tenant-a',
        eventId: target.event_id,
        endpointId: shipping.id,
      },
    ]);
  });

  it('shows its progress while it runs, and sends no more once cancelled', async () => {
    const { attempts, replays, billing, shipping, fetch } = tenantWithLog();
    attempts.seed(failed(billing.id));
    attempts.seed(failed(shipping.id));
    renderAt('/attempts', fetch);
    const release = replays.hold();

    const dialog = within(await openConfirm());
    await userEvent.click(dialog.getByRole('button', { name: 'Replay' }));

    expect(await screen.findByText('0 of at most 500 replayed')).toBeDefined();
    expect(
      screen.getByRole('progressbar', { name: 'Replaying failed deliveries' }),
    ).toBeDefined();
    await userEvent.click(
      screen.getByRole('button', { name: 'Cancel replay' }),
    );
    release();

    expect(
      await screen.findByText('Bulk replay cancelled after 0 replays'),
    ).toBeDefined();
    expect(replays.replays).toHaveLength(1);
  });

  it('cannot run while the log shows only deliveries that succeeded', async () => {
    const { attempts, billing, fetch } = tenantWithLog();
    attempts.seed({ endpoint_id: billing.id });
    renderAt('/attempts?status=success', fetch);

    await logRows();

    expect(screen.getByRole('button', { name: REPLAY_FAILED })).toHaveProperty(
      'disabled',
      true,
    );
  });

  it('says why it stopped when the API refused a replay', async () => {
    const { attempts, replays, shipping, fetch } = tenantWithLog();
    attempts.seed(failed(shipping.id));
    replays.failNext(problem(404, 'Not Found', { detail: 'Event not found' }));
    renderAt('/attempts', fetch);

    const dialog = within(await openConfirm());
    await userEvent.click(dialog.getByRole('button', { name: 'Replay' }));

    expect(
      await screen.findByText(
        'Bulk replay stopped after 0 replays: Event not found',
      ),
    ).toBeDefined();
  });

  it('offers another run once its summary is closed', async () => {
    const { attempts, shipping, fetch } = tenantWithLog();
    attempts.seed(failed(shipping.id));
    renderAt('/attempts', fetch);

    const dialog = within(await openConfirm());
    await userEvent.click(dialog.getByRole('button', { name: 'Replay' }));
    const summary = await screen.findByText('Replayed 1 failed delivery');
    const alert = summary.closest('[role="alert"]');
    if (!(alert instanceof HTMLElement)) throw new Error('expected an alert');
    await userEvent.click(within(alert).getByRole('button', { name: 'Close' }));

    await waitFor(() =>
      expect(screen.queryByText('Replayed 1 failed delivery')).toBeNull(),
    );
    expect(screen.getByRole('button', { name: REPLAY_FAILED })).toHaveProperty(
      'disabled',
      false,
    );
  });
});
