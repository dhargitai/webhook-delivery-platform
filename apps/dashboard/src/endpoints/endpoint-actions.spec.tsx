import { cleanup, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  FakeEndpointApi,
  problem,
  renderAt,
  storeSession,
} from '../testing/dashboard-harness.js';

const KEPT = 'https://hooks.acme.test/kept';
const TARGET = 'https://hooks.acme.test/target';

/** The list row of the endpoint at `url`, once it shows. */
async function rowOf(url: string): Promise<HTMLElement> {
  const link = await screen.findByRole('link', { name: url });
  const row = link.closest<HTMLElement>('[role="row"]');
  if (row === null) throw new Error(`no row around ${url}`);
  return row;
}

describe('acting on an endpoint from the list', () => {
  let api: FakeEndpointApi;
  let targetId: string;

  beforeEach(() => {
    window.sessionStorage.clear();
    storeSession('tenant-a');
    api = new FakeEndpointApi('tenant-a');
    api.seed(KEPT);
    targetId = api.seed(TARGET).id;
  });

  afterEach(() => {
    cleanup();
  });

  it('disables an endpoint, and enables it again', async () => {
    const user = userEvent.setup();
    renderAt('/endpoints', api.fetch);

    await user.click(
      within(await rowOf(TARGET)).getByRole('button', { name: 'Disable' }),
    );

    const enable = await within(await rowOf(TARGET)).findByRole('button', {
      name: 'Enable',
    });
    expect(within(await rowOf(TARGET)).getByText('disabled')).toBeDefined();
    expect(within(await rowOf(KEPT)).getByText('active')).toBeDefined();

    await user.click(enable);

    expect(
      await within(await rowOf(TARGET)).findByRole('button', {
        name: 'Disable',
      }),
    ).toBeDefined();
    expect(api.writes()).toEqual([
      expect.objectContaining({
        method: 'PATCH',
        path: `/v1/endpoints/${targetId}`,
        body: { status: 'disabled' },
      }),
      expect.objectContaining({
        method: 'PATCH',
        path: `/v1/endpoints/${targetId}`,
        body: { status: 'active' },
      }),
    ]);
  });

  it('asks before deleting, and deletes nothing on cancel', async () => {
    const user = userEvent.setup();
    renderAt('/endpoints', api.fetch);

    await user.click(
      within(await rowOf(TARGET)).getByRole('button', { name: 'Delete' }),
    );
    const confirm = screen.getByRole('dialog', { name: 'Delete endpoint?' });
    expect(within(confirm).getByText(TARGET, { exact: false })).toBeDefined();
    await user.click(within(confirm).getByRole('button', { name: 'Cancel' }));

    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(api.writes()).toEqual([]);
    expect(await rowOf(TARGET)).toBeDefined();
  });

  it('deletes the endpoint once confirmed, and only that one', async () => {
    const user = userEvent.setup();
    renderAt('/endpoints', api.fetch);

    await user.click(
      within(await rowOf(TARGET)).getByRole('button', { name: 'Delete' }),
    );
    await user.click(
      within(
        screen.getByRole('dialog', { name: 'Delete endpoint?' }),
      ).getByRole('button', { name: 'Delete' }),
    );

    // `hidden`, so a link only hidden behind the closing dialog still counts.
    await waitFor(() =>
      expect(
        screen.queryByRole('link', { name: TARGET, hidden: true }),
      ).toBeNull(),
    );
    expect(await rowOf(KEPT)).toBeDefined();
    expect(api.writes()).toEqual([
      expect.objectContaining({
        method: 'DELETE',
        path: `/v1/endpoints/${targetId}`,
      }),
    ]);
  });

  it('says so when the status cannot be changed, and keeps it as it was', async () => {
    const user = userEvent.setup();
    api.failNext(
      'PATCH',
      `/v1/endpoints/${targetId}`,
      problem(500, 'Internal Server Error'),
    );
    renderAt('/endpoints', api.fetch);

    await user.click(
      within(await rowOf(TARGET)).getByRole('button', { name: 'Disable' }),
    );

    expect((await screen.findByRole('alert')).textContent).toMatch(
      /could not disable the endpoint/i,
    );
    expect(within(await rowOf(TARGET)).getByText('active')).toBeDefined();
  });

  it('takes an endpoint already deleted elsewhere out of the list, with no error', async () => {
    const user = userEvent.setup();
    renderAt('/endpoints', api.fetch);
    const row = await rowOf(TARGET);
    api.deleteElsewhere(targetId);

    await user.click(within(row).getByRole('button', { name: 'Delete' }));
    await user.click(
      within(
        screen.getByRole('dialog', { name: 'Delete endpoint?' }),
      ).getByRole('button', { name: 'Delete' }),
    );

    // `hidden`, so a link only hidden behind the closing dialog still counts.
    await waitFor(() =>
      expect(
        screen.queryByRole('link', { name: TARGET, hidden: true }),
      ).toBeNull(),
    );
    expect(screen.queryByRole('alert')).toBeNull();
  });
});
