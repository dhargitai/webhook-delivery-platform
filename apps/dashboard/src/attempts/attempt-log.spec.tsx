import { cleanup, screen, within } from '@testing-library/react';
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
});
