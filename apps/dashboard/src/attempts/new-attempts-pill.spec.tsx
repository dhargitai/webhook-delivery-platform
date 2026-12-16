import { cleanup, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  fakeConnectLive,
  liveAttempt,
  logRows,
  renderAt,
  storeSession,
  tenantWithLog,
  type WireAttempt,
} from '../testing/dashboard-harness.js';

/** The event ids of the log's rows, top to bottom. */
async function rowEvents(): Promise<string[]> {
  return (await logRows()).map(
    (row) => within(row).getByText(/^Event /).textContent ?? '',
  );
}

const eventOf = (attempt: WireAttempt) => `Event ${attempt.event_id}`;

const pill = (name: string | RegExp) => screen.findByRole('button', { name });

/** The log at `path`, its socket connected, for a test to push attempts to. */
async function liveLogAt(path: string, log = tenantWithLog()) {
  const live = fakeConnectLive();
  renderAt(path, log.fetch, { connectLive: live.connectLive });
  const socket = live.open();
  socket.fire('connect');
  return { ...log, socket };
}

describe('the "N new" pill of the delivery log', () => {
  beforeEach(() => {
    window.sessionStorage.clear();
    storeSession('tenant-a');
  });

  afterEach(() => {
    cleanup();
  });

  it('counts new attempts without changing the rows in view', async () => {
    const log = tenantWithLog();
    const loaded = log.attempts.seed();
    const { attempts, socket } = await liveLogAt('/attempts', log);
    expect(await rowEvents()).toEqual([eventOf(loaded)]);

    socket.push([liveAttempt(attempts.seed()), liveAttempt(attempts.seed())]);

    expect(await pill('2 new')).toBeDefined();
    expect(await rowEvents()).toEqual([eventOf(loaded)]);
  });

  it('does not count an attempt the log already shows', async () => {
    const log = tenantWithLog();
    const loaded = log.attempts.seed();
    const { attempts, socket } = await liveLogAt('/attempts', log);
    await rowEvents();

    socket.push([liveAttempt(loaded), liveAttempt(attempts.seed())]);

    expect(await pill('1 new')).toBeDefined();
  });

  it('does not count an attempt outside the filters in the address', async () => {
    const log = tenantWithLog();
    log.attempts.seed({ status: 'failure', error: 'loaded' });
    const { attempts, socket } = await liveLogAt(
      '/attempts?status=failure',
      log,
    );
    await rowEvents();

    socket.push([
      liveAttempt(attempts.seed({ status: 'success' })),
      liveAttempt(attempts.seed({ status: 'failure', error: 'new' })),
    ]);

    expect(await pill('1 new')).toBeDefined();
  });

  it('shows the new attempts first, newest first, once clicked', async () => {
    const log = tenantWithLog();
    const loaded = log.attempts.seed();
    const { attempts, socket } = await liveLogAt('/attempts', log);
    await rowEvents();
    const oldest = attempts.seed();
    const middle = attempts.seed();
    const newest = attempts.seed();

    // Batches come in arrival order, not by time.
    socket.push([liveAttempt(middle)]);
    socket.push([liveAttempt(newest), liveAttempt(oldest)]);
    await userEvent.click(await pill('3 new'));

    expect(await rowEvents()).toEqual([
      eventOf(newest),
      eventOf(middle),
      eventOf(oldest),
      eventOf(loaded),
    ]);
    expect(screen.queryByRole('button', { name: /new/ })).toBeNull();
  });

  it('frees the room of shown attempts for the ones that follow', async () => {
    const { attempts, socket } = await liveLogAt('/attempts');
    await screen.findByText('No delivery attempts yet');

    socket.push(
      Array.from({ length: 600 }, () => liveAttempt(attempts.seed())),
    );
    await userEvent.click(await pill('600 new'));
    socket.push(
      Array.from({ length: 600 }, () => liveAttempt(attempts.seed())),
    );

    // Had the first 600 stayed buffered, 1200 would overflow the 1000 kept.
    expect(await pill('600 new')).toBeDefined();
  });

  it('keeps the scroll position as attempts arrive, and goes to the top on a click', async () => {
    const log = tenantWithLog();
    for (let i = 0; i < 30; i++) log.attempts.seed();
    const { attempts, socket } = await liveLogAt('/attempts', log);
    await rowEvents();
    const region = screen.getByRole('region', { name: 'Delivery log' });
    region.scrollTop = 500;

    socket.push([liveAttempt(attempts.seed())]);
    const newPill = await pill('1 new');
    expect(region.scrollTop).toBe(500);

    await userEvent.click(newPill);
    expect(region.scrollTop).toBe(0);
  });

  it('after a reconnect, offers to check for what the gap missed', async () => {
    const log = tenantWithLog();
    const loaded = log.attempts.seed();
    const { attempts, socket } = await liveLogAt('/attempts', log);
    await rowEvents();

    socket.fire('disconnect');
    // Sent while the socket was away: only the API has it.
    const missed = attempts.seed();
    socket.fire('connect');
    await userEvent.click(await pill('Check for new attempts'));

    expect(await screen.findByText(eventOf(missed))).toBeDefined();
    expect(await rowEvents()).toEqual([eventOf(missed), eventOf(loaded)]);
    expect(screen.queryByRole('button', { name: /new/ })).toBeNull();
  });

  it('past 1000 new attempts, reloads the log instead of showing a part', async () => {
    const log = tenantWithLog();
    log.attempts.seed();
    const { attempts, socket } = await liveLogAt('/attempts', log);
    await rowEvents();
    const fetchesBefore = attempts.requests.length;
    const batch = Array.from({ length: 1001 }, () =>
      liveAttempt(attempts.seed()),
    );
    const newest = attempts.seed();

    socket.push(batch);
    await userEvent.click(await pill('1000+ new'));

    // Only a reload has `newest`: it never came through the feed.
    expect(await screen.findByText(eventOf(newest))).toBeDefined();
    expect(attempts.requests.length).toBeGreaterThan(fetchesBefore);
    expect(screen.queryByRole('button', { name: /new/ })).toBeNull();
  });

  it('shows over an empty log, and its click shows the attempt', async () => {
    const { attempts, socket } = await liveLogAt('/attempts');
    expect(await screen.findByText('No delivery attempts yet')).toBeDefined();
    const first = attempts.seed();

    socket.push([liveAttempt(first)]);
    await userEvent.click(await pill('1 new'));

    expect(await rowEvents()).toEqual([eventOf(first)]);
  });
});
