import { cleanup, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  combine,
  FakeAttemptApi,
  FakeEndpointApi,
  logRows,
  problem,
  renderAt,
  storeSession,
} from '../testing/dashboard-harness.js';

const URL = 'https://hooks.acme.test/billing';

type User = ReturnType<typeof userEvent.setup>;

/** The event types the editor shows, as chips, in order. */
function chips(): string[] {
  const list = screen.getByRole('list', { name: 'Subscribed event types' });
  return within(list)
    .queryAllByRole('listitem')
    .map((item) => item.textContent);
}

async function addType(user: User, eventType: string) {
  await user.type(screen.getByLabelText('Event type'), eventType);
  await user.click(screen.getByRole('button', { name: 'Add' }));
}

describe('the endpoint page', () => {
  let api: FakeEndpointApi;
  let id: string;

  beforeEach(() => {
    window.sessionStorage.clear();
    storeSession('tenant-a');
    api = new FakeEndpointApi('tenant-a');
    id = api.seed(URL, { description: 'billing' }).id;
    api.subscribe(id, ['invoice.paid', 'invoice.failed']);
  });

  afterEach(() => {
    cleanup();
  });

  it('opens from the list, with the endpoint and its subscriptions', async () => {
    const user = userEvent.setup();
    renderAt('/endpoints', api.fetch);

    await user.click(await screen.findByRole('link', { name: URL }));

    expect(await screen.findByRole('heading', { name: URL })).toBeDefined();
    expect(screen.getByText('active')).toBeDefined();
    expect(screen.getByText('billing')).toBeDefined();
    await waitFor(() =>
      expect(chips()).toEqual(['invoice.failed', 'invoice.paid']),
    );
    expect(
      screen.getByRole('link', { name: 'Back to endpoints' }),
    ).toBeDefined();
  });

  describe('description', () => {
    it('saves an edited description', async () => {
      const user = userEvent.setup();
      renderAt(`/endpoints/${id}`, api.fetch);

      await user.click(await screen.findByRole('button', { name: 'Edit' }));
      const field = screen.getByLabelText('Description');
      await user.clear(field);
      await user.type(field, 'payments');
      await user.click(screen.getByRole('button', { name: 'Save' }));

      expect(await screen.findByText('payments')).toBeDefined();
      expect(api.writes()).toEqual([
        expect.objectContaining({
          method: 'PATCH',
          path: `/v1/endpoints/${id}`,
          body: { description: 'payments' },
        }),
      ]);
    });

    it('clears the description when the field is emptied', async () => {
      const user = userEvent.setup();
      renderAt(`/endpoints/${id}`, api.fetch);

      await user.click(await screen.findByRole('button', { name: 'Edit' }));
      await user.clear(screen.getByLabelText('Description'));
      await user.click(screen.getByRole('button', { name: 'Save' }));

      expect(await screen.findByText('No description')).toBeDefined();
      expect(api.writes()[0]?.body).toEqual({ description: null });
    });

    it('changes nothing on cancel', async () => {
      const user = userEvent.setup();
      renderAt(`/endpoints/${id}`, api.fetch);

      await user.click(await screen.findByRole('button', { name: 'Edit' }));
      await user.type(screen.getByLabelText('Description'), ' and more');
      await user.click(screen.getByRole('button', { name: 'Cancel' }));

      expect(screen.getByText('billing')).toBeDefined();
      expect(api.writes()).toEqual([]);
    });

    it('shows why a description was refused, and keeps it', async () => {
      const user = userEvent.setup();
      api.failNext(
        'PATCH',
        `/v1/endpoints/${id}`,
        problem(422, 'Validation failed', {
          errors: [
            {
              path: 'description',
              message: 'Too big: expected string to have <=500 characters',
            },
          ],
        }),
      );
      renderAt(`/endpoints/${id}`, api.fetch);

      await user.click(await screen.findByRole('button', { name: 'Edit' }));
      await user.type(screen.getByLabelText('Description'), ' more');
      await user.click(screen.getByRole('button', { name: 'Save' }));

      expect(
        await screen.findByText(/expected string to have <=500/),
      ).toBeDefined();
      expect(
        (screen.getByLabelText('Description') as HTMLInputElement).value,
      ).toBe('billing more');
    });
  });

  describe('subscriptions', () => {
    it('saves the edited set, then shows it as the API keeps it', async () => {
      const user = userEvent.setup();
      renderAt(`/endpoints/${id}`, api.fetch);
      await waitFor(() =>
        expect(chips()).toEqual(['invoice.failed', 'invoice.paid']),
      );
      const save = screen.getByRole('button', { name: 'Save subscriptions' });
      expect(save).toHaveProperty('disabled', true);

      await addType(user, 'card.moved');
      // A chip is a button named by its type; Delete removes it.
      await user.click(screen.getByRole('button', { name: 'invoice.paid' }));
      await user.keyboard('{Delete}');
      expect(save).toHaveProperty('disabled', false);
      await user.click(save);

      await waitFor(() =>
        expect(chips()).toEqual(['card.moved', 'invoice.failed']),
      );
      // The editor starts again from the stored set, with a button of its own.
      await waitFor(() =>
        expect(
          screen.getByRole('button', { name: 'Save subscriptions' }),
        ).toHaveProperty('disabled', true),
      );
      expect(api.writes()).toEqual([
        expect.objectContaining({
          method: 'PUT',
          path: `/v1/endpoints/${id}/subscriptions`,
          body: { event_types: ['invoice.failed', 'card.moved'] },
        }),
      ]);
    });

    it('adds a type on Enter too', async () => {
      const user = userEvent.setup();
      renderAt(`/endpoints/${id}`, api.fetch);
      await waitFor(() => expect(chips()).toHaveLength(2));

      await user.type(screen.getByLabelText('Event type'), 'card.moved{Enter}');

      expect(chips()).toEqual(['invoice.failed', 'invoice.paid', 'card.moved']);
      expect(api.writes()).toEqual([]);
    });

    it('ignores a type already in the set, and a blank one', async () => {
      const user = userEvent.setup();
      renderAt(`/endpoints/${id}`, api.fetch);
      await waitFor(() => expect(chips()).toHaveLength(2));

      await addType(user, 'invoice.paid');
      await addType(user, '   ');

      expect(chips()).toEqual(['invoice.failed', 'invoice.paid']);
      expect(
        screen.getByRole('button', { name: 'Save subscriptions' }),
      ).toHaveProperty('disabled', true);
    });

    it('says when nothing is subscribed', async () => {
      api.subscribe(id, []);
      renderAt(`/endpoints/${id}`, api.fetch);

      expect(
        await screen.findByText(/receives nothing until it is subscribed/i),
      ).toBeDefined();
    });

    it('shows why a set was refused, and keeps the edits', async () => {
      const user = userEvent.setup();
      api.failNext(
        'PUT',
        `/v1/endpoints/${id}/subscriptions`,
        problem(422, 'Validation failed', {
          errors: [
            {
              path: 'event_types',
              message: 'Too big: expected array to have <=50 items',
            },
          ],
        }),
      );
      renderAt(`/endpoints/${id}`, api.fetch);
      await waitFor(() => expect(chips()).toHaveLength(2));

      await addType(user, 'card.moved');
      await user.click(
        screen.getByRole('button', { name: 'Save subscriptions' }),
      );

      expect(
        await screen.findByText(/expected array to have <=50 items/),
      ).toBeDefined();
      expect(chips()).toEqual(['invoice.failed', 'invoice.paid', 'card.moved']);
    });
  });

  it('opens its own delivery log', async () => {
    const user = userEvent.setup();
    const other = api.seed('https://hooks.acme.test/other');
    const attempts = new FakeAttemptApi('tenant-a');
    attempts.seed({ endpoint_id: id, status: 'failure', error: 'ours' });
    attempts.seed({ endpoint_id: other.id, status: 'failure', error: 'other' });
    const { history } = renderAt(`/endpoints/${id}`, combine(api, attempts));

    await user.click(
      await screen.findByRole('link', { name: 'View its delivery log' }),
    );

    const rows = await logRows();
    expect(history.location.pathname).toBe('/attempts');
    expect(
      Object.fromEntries(new URLSearchParams(history.location.search)),
    ).toEqual({ endpoint_id: id });
    expect(rows).toHaveLength(1);
    expect(within(rows[0] as HTMLElement).getByText('ours')).toBeDefined();
    await waitFor(() => {
      const select = screen.getByLabelText<HTMLSelectElement>('Endpoint');
      expect(select.selectedOptions[0]?.textContent).toBe(URL);
    });
  });

  it('says so for an endpoint that does not exist', async () => {
    renderAt('/endpoints/0193b5a2-7c1e-7a3b-9f00-0000000000ff', api.fetch);

    expect(await screen.findByText('Endpoint not found')).toBeDefined();
    expect(
      screen.getByRole('link', { name: 'Back to endpoints' }),
    ).toBeDefined();
  });
});
