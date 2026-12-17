import { cleanup, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  END_OF_LOG,
  fakeApi,
  logRows,
  problem,
  renderAt,
  scrollLogToBottom,
  storeSession,
  tenantWithLog,
} from '../testing/dashboard-harness.js';
import { COMPACT_ROW_HEIGHT } from './attempt-log.js';

/** The text of `element`'s cell in `column`. */
function cell(element: HTMLElement, column: string): string | null {
  const found = element.querySelector(`[data-column="${column}"]`);
  if (found === null) throw new Error(`no ${column} cell`);
  return found.textContent;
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
    const { attempts, billing, shipping, fetch } = tenantWithLog();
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
    expect(cell(newest, 'endpoint')).toBe('https://hooks.acme.test/shipping');
    expect(cell(newest, 'status')).toBe('failure');
    expect(cell(newest, 'http')).toBe('503');
    expect(cell(newest, 'attempt')).toBe('2');
    expect(failed.getByText('http_error: HTTP 503')).toBeDefined();
    expect(cell(oldest, 'endpoint')).toBe('https://hooks.acme.test/billing');
    expect(cell(oldest, 'status')).toBe('success');
    expect(cell(oldest, 'http')).toBe('200');
  });

  it('names its columns in a header that stays put above the scrolled log', async () => {
    const { attempts, fetch } = tenantWithLog();
    attempts.seed({
      status: 'failure',
      http_status: null,
      latency_ms: 0,
      error: 'circuit_open: the circuit is open',
      attempt_no: 3,
    });
    renderAt('/attempts', fetch);
    const [row] = await logRows();
    if (row === undefined) throw new Error('expected a row');

    const header = screen.getByRole('group', { name: 'Delivery log columns' });
    expect(
      screen.getByRole('region', { name: 'Delivery log' }).contains(header),
    ).toBe(false);
    expect(header.textContent).toBe('StatusTimeEndpointAttemptHTTPLatency');
    // Each header cell names the cell of the same column in a row, which
    // keeps its place when an attempt has no HTTP status.
    for (const [column, label, value] of [
      ['attempt', 'Attempt', '3'],
      ['http', 'HTTP', ''],
      ['latency', 'Latency', '0 ms'],
    ] as const) {
      expect(cell(header, column)).toBe(label);
      expect(cell(row, column)).toBe(value);
    }
  });

  it("never shows another tenant's attempts", async () => {
    const { attempts, fetch } = tenantWithLog();
    attempts.seed({ error: 'ours', status: 'failure' });
    attempts.seed({ error: 'theirs', status: 'failure' }, 'tenant-b');

    renderAt('/attempts', fetch);

    const rows = await logRows();
    expect(rows).toHaveLength(1);
    expect(within(rows[0] as HTMLElement).getByText('ours')).toBeDefined();
    expect(screen.queryByText('theirs')).toBeNull();
  });

  it('applies the filters the address holds', async () => {
    const { attempts, billing, shipping, fetch } = tenantWithLog();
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
    const { attempts, fetch } = tenantWithLog();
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
    const { fetch } = tenantWithLog();

    renderAt('/attempts', fetch);

    expect(await screen.findByText('No delivery attempts yet')).toBeDefined();
  });

  it('says so when the log cannot be loaded', async () => {
    const { attempts, fetch } = tenantWithLog();
    attempts.failNext(problem(503, 'Service Unavailable'));

    renderAt('/attempts', fetch);

    expect(
      await screen.findByText(
        'Could not load the delivery log. Reload the page to try again.',
      ),
    ).toBeDefined();
  });

  it('scrolls through a large history a page at a time, rendering only the rows in view', async () => {
    const { attempts, fetch } = tenantWithLog();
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
        await scrollLogToBottom();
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
    const { attempts, fetch } = tenantWithLog();
    for (let i = 0; i < 150; i += 1) attempts.seed();
    renderAt('/attempts', fetch);

    await waitFor(async () => {
      await scrollLogToBottom();
      expect(screen.getByText(END_OF_LOG)).toBeDefined();
    });
    await scrollLogToBottom();
    await scrollLogToBottom();

    // Give a wrongly started fetch the time to be sent.
    await new Promise((resolve) => setTimeout(resolve, 100));
    expect(attempts.queries()).toHaveLength(2);
  });

  it("marks a replay's attempts", async () => {
    const { attempts, fetch } = tenantWithLog();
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

  describe('on a phone', () => {
    const PHONE = 375;

    it('stacks each row under no column header, the replay on its error line', async () => {
      const { attempts, shipping, fetch } = tenantWithLog();
      attempts.seed({
        endpoint_id: shipping.id,
        status: 'failure',
        http_status: 503,
        latency_ms: 12,
        error: 'http_error: HTTP 503',
        attempt_no: 2,
      });
      renderAt('/attempts', fetch, { viewportWidth: PHONE });
      const [row] = await logRows();
      if (row === undefined) throw new Error('expected a row');

      expect(
        screen.queryByRole('group', { name: 'Delivery log columns' }),
      ).toBeNull();
      const failed = within(row);
      expect(
        failed.getByText('https://hooks.acme.test/shipping'),
      ).toBeDefined();
      expect(failed.getByText('Attempt 2 · HTTP 503 · 12 ms')).toBeDefined();
      expect(failed.getByText('http_error: HTTP 503')).toBeDefined();
      expect(
        failed.getByRole('button', { name: 'Replay delivery' }),
      ).toBeDefined();
    });

    it('leaves the HTTP status out of the summary when there is none', async () => {
      const { attempts, fetch } = tenantWithLog();
      attempts.seed({
        status: 'failure',
        http_status: null,
        latency_ms: 0,
        error: 'circuit_open: the circuit is open',
        attempt_no: 3,
      });
      renderAt('/attempts', fetch, { viewportWidth: PHONE });
      const [row] = await logRows();
      if (row === undefined) throw new Error('expected a row');

      expect(within(row).getByText('Attempt 3 · 0 ms')).toBeDefined();
    });

    it('places the rows at the taller height their stacked lines take', async () => {
      const { attempts, fetch } = tenantWithLog();
      attempts.seed();
      attempts.seed();
      renderAt('/attempts', fetch, { viewportWidth: PHONE });
      const [first, second] = await logRows();
      if (first === undefined || second === undefined) {
        throw new Error('expected two rows');
      }

      // The rows are never measured, so a row taller than the height the
      // list gives it would overlap the next one.
      expect(first.style.height).toBe(`${COMPACT_ROW_HEIGHT}px`);
      expect(second.style.transform).toBe(
        `translateY(${COMPACT_ROW_HEIGHT}px)`,
      );
    });
  });
});
