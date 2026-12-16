import {
  cleanup,
  fireEvent,
  screen,
  waitFor,
  within,
} from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  combine,
  FakeAttemptApi,
  FakeEndpointApi,
  fakeApi,
  problem,
  renderAt,
  storeSession,
} from '../testing/dashboard-harness.js';

/** The tenant's two endpoints and their (initially empty) delivery log. */
function tenantApi(tenantId = 'tenant-a') {
  const endpoints = new FakeEndpointApi(tenantId);
  const billing = endpoints.seed('https://hooks.acme.test/billing');
  const shipping = endpoints.seed('https://hooks.acme.test/shipping');
  const attempts = new FakeAttemptApi(tenantId);
  return {
    attempts,
    billing,
    shipping,
    fetch: combine(endpoints, attempts),
  };
}

/** The rows of the delivery log, once it has loaded. */
async function logRows(): Promise<HTMLElement[]> {
  const log = await screen.findByRole('list', { name: 'Delivery attempts' });
  return within(log).getAllByRole('listitem');
}

/**
 * Scrolls the log to the bottom of what it has loaded, as a user would.
 * jsdom has no layout, so the bottom is read from the height the list
 * claims for its loaded rows; jsdom keeps the `scrollTop` it is given.
 */
async function scrollToBottom(): Promise<void> {
  const region = await screen.findByRole('region', { name: 'Delivery log' });
  const content = region.firstElementChild;
  if (!(content instanceof HTMLElement)) throw new Error('no log content');
  region.scrollTop = Number.parseFloat(content.style.height);
  fireEvent.scroll(region);
}

const END_OF_LOG = 'End of the delivery log';

describe('the delivery log', () => {
  beforeEach(() => {
    window.sessionStorage.clear();
    storeSession('tenant-a');
  });

  afterEach(() => {
    cleanup();
  });

  it("opens from the navigation on the tenant's attempts, newest first", async () => {
    const { attempts, billing, shipping, fetch } = tenantApi();
    attempts.seed({ endpoint_id: billing.id });
    attempts.seed({
      endpoint_id: shipping.id,
      status: 'failure',
      http_status: 503,
      error: 'http_error: HTTP 503',
      attempt_no: 2,
    });
    renderAt('/endpoints', fetch);

    await userEvent.click(
      await screen.findByRole('link', { name: 'Delivery log' }),
    );

    const [newest, oldest] = await logRows();
    if (newest === undefined || oldest === undefined) {
      throw new Error('expected two rows');
    }
    const failed = within(newest);
    expect(failed.getByText('https://hooks.acme.test/shipping')).toBeDefined();
    expect(failed.getByText('failure')).toBeDefined();
    expect(failed.getByText('HTTP 503')).toBeDefined();
    expect(failed.getByText('http_error: HTTP 503')).toBeDefined();
    expect(failed.getByText('Attempt 2')).toBeDefined();
    const delivered = within(oldest);
    expect(
      delivered.getByText('https://hooks.acme.test/billing'),
    ).toBeDefined();
    expect(delivered.getByText('success')).toBeDefined();
    expect(delivered.getByText('HTTP 200')).toBeDefined();
  });

  it("never shows another tenant's attempts", async () => {
    const { attempts, fetch } = tenantApi();
    attempts.seed({ error: 'ours', status: 'failure' });
    attempts.seed({ error: 'theirs', status: 'failure' }, 'tenant-b');

    renderAt('/attempts', fetch);

    const rows = await logRows();
    expect(rows).toHaveLength(1);
    expect(within(rows[0] as HTMLElement).getByText('ours')).toBeDefined();
    expect(screen.queryByText('theirs')).toBeNull();
  });

  it('applies the filters the address holds', async () => {
    const { attempts, billing, shipping, fetch } = tenantApi();
    attempts.seed({
      endpoint_id: billing.id,
      status: 'failure',
      error: 'match',
    });
    attempts.seed({ endpoint_id: billing.id, error: null });
    attempts.seed({
      endpoint_id: shipping.id,
      status: 'failure',
      error: 'other',
    });

    renderAt(`/attempts?status=failure&endpoint_id=${billing.id}`, fetch);

    const rows = await logRows();
    expect(rows).toHaveLength(1);
    expect(within(rows[0] as HTMLElement).getByText('match')).toBeDefined();
    const query = attempts.queries()[0];
    expect(query?.get('status')).toBe('failure');
    expect(query?.get('endpoint_id')).toBe(billing.id);
  });

  it('ignores a filter in the address that is not valid', async () => {
    const { attempts, fetch } = tenantApi();
    attempts.seed();
    attempts.seed();

    renderAt('/attempts?event_id=not-a-uuid&status=lost', fetch);

    expect(await logRows()).toHaveLength(2);
    const query = attempts.queries()[0];
    expect(query?.has('event_id')).toBe(false);
    expect(query?.has('status')).toBe(false);
  });

  it('shows that it is loading', async () => {
    const fetch = fakeApi(({ path }) =>
      path.startsWith('/v1/attempts')
        ? new Promise<Response>(() => {})
        : undefined,
    );

    renderAt('/attempts', fetch);

    expect(
      await screen.findByRole('progressbar', {
        name: 'Loading the delivery log',
      }),
    ).toBeDefined();
  });

  it('says so when the tenant has no attempts yet', async () => {
    const { fetch } = tenantApi();

    renderAt('/attempts', fetch);

    expect(await screen.findByText('No delivery attempts yet')).toBeDefined();
  });

  it('says so when the log cannot be loaded', async () => {
    const { attempts, fetch } = tenantApi();
    attempts.failNext(problem(503, 'Service Unavailable'));

    renderAt('/attempts', fetch);

    expect(
      await screen.findByText(
        'Could not load the delivery log. Reload the page to try again.',
      ),
    ).toBeDefined();
  });

  it('scrolls through a large history a page at a time, rendering only the rows in view', async () => {
    const { attempts, fetch } = tenantApi();
    const oldest = attempts.seed({
      error: 'the oldest attempt',
      status: 'failure',
    });
    for (let i = 1; i < 2000; i += 1) attempts.seed();
    renderAt('/attempts', fetch);

    // Until the user scrolls, the first page is all that is asked for.
    await logRows();
    await new Promise((resolve) => setTimeout(resolve, 100));
    expect(attempts.queries()).toHaveLength(1);

    // Each scroll to the bottom brings the next page, until there is none.
    await waitFor(
      async () => {
        await scrollToBottom();
        expect(screen.getByText(END_OF_LOG)).toBeDefined();
      },
      { timeout: 20_000, interval: 50 },
    );

    const queries = attempts.queries();
    expect(queries).toHaveLength(20);
    // Each page continues where the one before it ended.
    const pages = attempts.responses();
    for (let i = 1; i < queries.length; i += 1) {
      expect(queries[i]?.get('cursor')).toBe(pages[i - 1]?.next_cursor);
    }
    expect(queries[0]?.has('cursor')).toBe(false);
    // 2,000 attempts are loaded, but only a window of them is in the DOM.
    const rows = await logRows();
    expect(rows.length).toBeLessThan(40);
    expect(screen.getByText('the oldest attempt')).toBeDefined();
    expect(oldest.id).toBe(pages.at(-1)?.data.at(-1)?.id);
  }, 30_000);

  it('asks for nothing more once the last page is in', async () => {
    const { attempts, fetch } = tenantApi();
    for (let i = 0; i < 150; i += 1) attempts.seed();
    renderAt('/attempts', fetch);

    await waitFor(async () => {
      await scrollToBottom();
      expect(screen.getByText(END_OF_LOG)).toBeDefined();
    });
    await scrollToBottom();
    await scrollToBottom();

    // Give a wrongly started fetch the time to be sent.
    await new Promise((resolve) => setTimeout(resolve, 100));
    expect(attempts.queries()).toHaveLength(2);
  });

  it("marks a replay's attempts", async () => {
    const { attempts, fetch } = tenantApi();
    attempts.seed({ error: 'original', status: 'failure' });
    attempts.seed({
      error: 'replayed',
      status: 'failure',
      replay_id: '0193b5a2-7c1e-7a3b-9f00-0000000000a1',
    });

    renderAt('/attempts', fetch);

    const [replayed, original] = await logRows();
    expect(within(replayed as HTMLElement).getByText('replayed')).toBeDefined();
    expect(within(replayed as HTMLElement).getByText('Replay')).toBeDefined();
    expect(within(original as HTMLElement).queryByText('Replay')).toBeNull();
  });
});
