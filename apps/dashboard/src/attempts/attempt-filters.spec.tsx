import { cleanup, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  END_OF_LOG,
  eventIdOf,
  logRows,
  renderAt,
  scrollLogToBottom,
  storeSession,
  tenantWithLog,
} from '../testing/dashboard-harness.js';

/** The filters the address holds, as the browser's address bar would. */
function addressFilters(history: { location: { search: string } }) {
  return Object.fromEntries(new URLSearchParams(history.location.search));
}

/** The text of every row's error line, to tell the rows apart. */
async function rowErrors(): Promise<string[]> {
  return (await logRows()).map(
    (row) => within(row).queryByTitle(/.*/)?.textContent ?? '',
  );
}

describe('the delivery log filters', () => {
  beforeEach(() => {
    window.sessionStorage.clear();
    storeSession('tenant-a');
  });

  afterEach(() => {
    cleanup();
  });

  it('narrows the log to a status and puts it in the address', async () => {
    const user = userEvent.setup();
    const { attempts, fetch } = tenantWithLog();
    attempts.seed({ status: 'failure', error: 'failed' });
    attempts.seed({ status: 'success', error: 'delivered' });
    const { history } = renderAt('/attempts', fetch);
    expect(await rowErrors()).toEqual(['delivered', 'failed']);

    await user.selectOptions(screen.getByLabelText('Status'), 'Failed');

    await waitFor(async () => {
      expect(await rowErrors()).toEqual(['failed']);
    });
    expect(addressFilters(history)).toEqual({ status: 'failure' });
    expect(attempts.queries().at(-1)?.get('status')).toBe('failure');
  });

  it('narrows the log to an endpoint, chosen by its URL', async () => {
    const user = userEvent.setup();
    const { attempts, billing, shipping, fetch } = tenantWithLog();
    attempts.seed({ endpoint_id: billing.id, error: 'to billing' });
    attempts.seed({ endpoint_id: shipping.id, error: 'to shipping' });
    const { history } = renderAt('/attempts', fetch);
    await logRows();

    await user.selectOptions(
      screen.getByLabelText('Endpoint'),
      'https://hooks.acme.test/shipping',
    );

    await waitFor(async () => {
      expect(await rowErrors()).toEqual(['to shipping']);
    });
    expect(addressFilters(history)).toEqual({ endpoint_id: shipping.id });
  });

  it('narrows the log to an event only once its id is whole', async () => {
    const user = userEvent.setup();
    const { attempts, fetch } = tenantWithLog();
    const wanted = attempts.seed({ event_id: eventIdOf(500), error: 'wanted' });
    attempts.seed({ error: 'other' });
    const { history } = renderAt('/attempts', fetch);
    await logRows();
    const field = screen.getByLabelText('Event id');

    await user.type(field, wanted.event_id.slice(0, 12));

    expect(await screen.findByText('Enter a whole event id')).toBeDefined();
    expect(attempts.queries()).toHaveLength(1);
    expect(addressFilters(history)).toEqual({});

    await user.type(field, wanted.event_id.slice(12));

    await waitFor(async () => {
      expect(await rowErrors()).toEqual(['wanted']);
    });
    expect(screen.queryByText('Enter a whole event id')).toBeNull();
    expect(addressFilters(history)).toEqual({ event_id: wanted.event_id });

    // Editing the applied id keeps the log on that event until it is whole.
    await user.type(field, '{Backspace}');

    expect(await screen.findByText('Enter a whole event id')).toBeDefined();
    expect(addressFilters(history)).toEqual({ event_id: wanted.event_id });
    expect(await rowErrors()).toEqual(['wanted']);

    await user.clear(field);

    await waitFor(async () => {
      expect(await rowErrors()).toEqual(['other', 'wanted']);
    });
    expect(addressFilters(history)).toEqual({});
  });

  it('starts again from the first page when a filter changes', async () => {
    const user = userEvent.setup();
    const { attempts, fetch } = tenantWithLog();
    for (let i = 0; i < 150; i += 1) {
      attempts.seed(i % 2 === 0 ? { status: 'failure', error: `f${i}` } : {});
    }
    renderAt('/attempts', fetch);
    await waitFor(async () => {
      await scrollLogToBottom();
      expect(screen.getByText(END_OF_LOG)).toBeDefined();
    });
    expect(attempts.queries()).toHaveLength(2);

    await user.selectOptions(screen.getByLabelText('Status'), 'Failed');

    await waitFor(() => {
      expect(attempts.queries()).toHaveLength(3);
    });
    const query = attempts.queries()[2];
    expect(query?.get('status')).toBe('failure');
    expect(query?.has('cursor')).toBe(false);
    await waitFor(async () => {
      expect((await rowErrors())[0]).toBe('f148');
    });
  });

  it('clears every filter at once', async () => {
    const user = userEvent.setup();
    const { attempts, billing, fetch } = tenantWithLog();
    const wanted = attempts.seed({
      endpoint_id: billing.id,
      status: 'failure',
      error: 'wanted',
    });
    attempts.seed({ error: 'other' });
    const { history } = renderAt(
      `/attempts?endpoint_id=${billing.id}&status=failure&event_id=${wanted.event_id}`,
      fetch,
    );
    expect(await rowErrors()).toEqual(['wanted']);

    await user.click(screen.getByRole('button', { name: 'Clear filters' }));

    await waitFor(async () => {
      expect(await rowErrors()).toEqual(['other', 'wanted']);
    });
    expect(addressFilters(history)).toEqual({});
    expect(screen.getByLabelText<HTMLInputElement>('Event id').value).toBe('');
    expect(
      screen
        .getByRole('button', { name: 'Clear filters' })
        .hasAttribute('disabled'),
    ).toBe(true);
  });

  it('shows the filters a link opens the log with', async () => {
    const { attempts, billing, fetch } = tenantWithLog();
    const wanted = attempts.seed({
      endpoint_id: billing.id,
      status: 'failure',
    });

    renderAt(
      `/attempts?endpoint_id=${billing.id}&status=failure&event_id=${wanted.event_id}`,
      fetch,
    );

    await waitFor(() => {
      const endpoint = screen.getByLabelText<HTMLSelectElement>('Endpoint');
      expect(endpoint.selectedOptions[0]?.textContent).toBe(
        'https://hooks.acme.test/billing',
      );
    });
    const status = screen.getByLabelText<HTMLSelectElement>('Status');
    expect(status.selectedOptions[0]?.textContent).toBe('Failed');
    expect(screen.getByLabelText<HTMLInputElement>('Event id').value).toBe(
      wanted.event_id,
    );
  });

  it('says so when no attempt matches the filters', async () => {
    const { attempts, fetch } = tenantWithLog();
    attempts.seed({ status: 'success' });

    renderAt('/attempts?status=failure', fetch);

    expect(
      await screen.findByText('No attempts match these filters'),
    ).toBeDefined();
    expect(screen.queryByText('No delivery attempts yet')).toBeNull();
  });

  it("keeps each select's label clear of its default choice", async () => {
    const { attempts, fetch } = tenantWithLog();
    attempts.seed();

    renderAt('/attempts', fetch);
    await logRows();

    // The default choice ("All endpoints", "Any status") has an empty value,
    // which MUI takes as an empty field and lays the label over it.
    for (const name of ['Endpoint', 'Status']) {
      const label = screen.getByText(name, { selector: 'label' });
      expect(label.getAttribute('data-shrink')).toBe('true');
    }
  });

  describe('on a phone', () => {
    const PHONE = 375;
    const toggle = (name: RegExp | string) =>
      screen.getByRole('button', { name });

    it('keeps the filters folded until asked for, then filters as on a wide screen', async () => {
      const user = userEvent.setup();
      const { attempts, fetch } = tenantWithLog();
      attempts.seed({ status: 'failure', error: 'failed' });
      attempts.seed({ status: 'success', error: 'delivered' });
      const { history } = renderAt('/attempts', fetch, {
        viewportWidth: PHONE,
      });
      expect(await rowErrors()).toEqual(['delivered', 'failed']);

      expect(screen.queryByLabelText('Status')).toBeNull();
      expect(toggle('Filters').getAttribute('aria-expanded')).toBe('false');

      await user.click(toggle('Filters'));
      expect(toggle('Filters').getAttribute('aria-expanded')).toBe('true');
      await user.selectOptions(screen.getByLabelText('Status'), 'Failed');

      await waitFor(async () => {
        expect(await rowErrors()).toEqual(['failed']);
      });
      expect(addressFilters(history)).toEqual({ status: 'failure' });
      expect(toggle('Filters (1)')).toBeDefined();
    });

    it('counts the filters the address holds, down to none once cleared', async () => {
      const user = userEvent.setup();
      const { attempts, billing, fetch } = tenantWithLog();
      attempts.seed({ endpoint_id: billing.id, status: 'failure' });
      renderAt(`/attempts?endpoint_id=${billing.id}&status=failure`, fetch, {
        viewportWidth: PHONE,
      });
      await logRows();

      await user.click(toggle('Filters (2)'));
      await user.click(screen.getByRole('button', { name: 'Clear filters' }));

      await waitFor(() => {
        expect(toggle(/^Filters/).textContent).toBe('Filters');
      });
    });
  });
});
