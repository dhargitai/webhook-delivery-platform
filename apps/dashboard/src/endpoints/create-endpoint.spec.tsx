import { cleanup, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { dialogClasses } from '@mui/material/Dialog';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  FakeEndpointApi,
  problem,
  renderAt,
  storeSession,
} from '../testing/dashboard-harness.js';

type User = ReturnType<typeof userEvent.setup>;

/** Stands in for the browser's clipboard; set after `userEvent.setup()`, which installs its own. */
function fakeClipboard(writeText: (text: string) => Promise<void>) {
  const clipboard = { writeText: vi.fn(writeText) };
  Object.defineProperty(window.navigator, 'clipboard', {
    value: clipboard,
    configurable: true,
  });
  return clipboard;
}

async function openForm(user: User) {
  await user.click(await screen.findByRole('button', { name: 'New endpoint' }));
  return screen.getByRole('dialog', { name: 'New endpoint' });
}

async function fillAndCreate(
  user: User,
  form: HTMLElement,
  { url, description = '' }: { url: string; description?: string },
) {
  await user.type(within(form).getByLabelText(/^URL/), url);
  if (description !== '') {
    await user.type(within(form).getByLabelText('Description'), description);
  }
  await user.click(within(form).getByRole('button', { name: 'Create' }));
}

describe('creating an endpoint', () => {
  let api: FakeEndpointApi;

  beforeEach(() => {
    window.sessionStorage.clear();
    storeSession('tenant-a');
    api = new FakeEndpointApi('tenant-a');
  });

  afterEach(() => {
    cleanup();
  });

  it('registers the endpoint, shows its secret once, then lists it', async () => {
    const user = userEvent.setup();
    renderAt('/endpoints', api.fetch);

    await fillAndCreate(user, await openForm(user), {
      url: 'https://hooks.acme.test/in',
      description: 'billing',
    });

    expect(api.writes()).toEqual([
      expect.objectContaining({
        method: 'POST',
        path: '/v1/endpoints',
        body: { url: 'https://hooks.acme.test/in', description: 'billing' },
      }),
    ]);
    const secret = await screen.findByRole('dialog', {
      name: 'Signing secret',
    });
    // Masked, so no session recording (Microsoft Clarity) holds the secret.
    expect(
      within(secret)
        .getByText('whsec_secret1')
        .getAttribute('data-clarity-mask'),
    ).toBe('true');
    expect(within(secret).getByText(/shown only now/i)).toBeDefined();

    // The list behind the dialog is hidden from assistive tech until it closes.
    await user.click(
      within(secret).getByRole('button', { name: "I've stored it" }),
    );
    expect(
      await screen.findByRole('link', { name: 'https://hooks.acme.test/in' }),
    ).toBeDefined();
  });

  it('sends an empty description as none', async () => {
    const user = userEvent.setup();
    renderAt('/endpoints', api.fetch);

    await fillAndCreate(user, await openForm(user), {
      url: 'https://hooks.acme.test/in',
    });

    await screen.findByRole('dialog', { name: 'Signing secret' });
    expect(api.writes()[0]?.body).toEqual({
      url: 'https://hooks.acme.test/in',
      description: null,
    });
  });

  it('copies the secret to the clipboard', async () => {
    const user = userEvent.setup();
    const clipboard = fakeClipboard(async () => {});
    renderAt('/endpoints', api.fetch);
    await fillAndCreate(user, await openForm(user), {
      url: 'https://hooks.acme.test/in',
    });
    const secret = await screen.findByRole('dialog', {
      name: 'Signing secret',
    });

    await user.click(within(secret).getByRole('button', { name: 'Copy' }));

    expect(clipboard.writeText).toHaveBeenCalledWith('whsec_secret1');
    expect(await within(secret).findByText('Copied')).toBeDefined();
  });

  it('asks to copy by hand when the clipboard is refused', async () => {
    const user = userEvent.setup();
    fakeClipboard(() => Promise.reject(new Error('NotAllowedError')));
    renderAt('/endpoints', api.fetch);
    await fillAndCreate(user, await openForm(user), {
      url: 'https://hooks.acme.test/in',
    });
    const secret = await screen.findByRole('dialog', {
      name: 'Signing secret',
    });

    await user.click(within(secret).getByRole('button', { name: 'Copy' }));

    expect(await within(secret).findByText(/copy it by hand/i)).toBeDefined();
  });

  it('keeps the secret open until the user says it is stored, then forgets it', async () => {
    const user = userEvent.setup();
    renderAt('/endpoints', api.fetch);
    await fillAndCreate(user, await openForm(user), {
      url: 'https://hooks.acme.test/in',
    });
    const secret = await screen.findByRole('dialog', {
      name: 'Signing secret',
    });

    await user.keyboard('{Escape}');
    expect(screen.getByRole('dialog', { name: 'Signing secret' })).toBe(secret);

    await user.click(
      within(secret).getByRole('button', { name: "I've stored it" }),
    );

    expect(screen.queryByRole('dialog')).toBeNull();
    expect(screen.queryByText('whsec_secret1')).toBeNull();
  });

  it('shows a refused field on the field, and keeps what was typed', async () => {
    const user = userEvent.setup();
    api.failNext(
      'POST',
      '/v1/endpoints',
      problem(422, 'Validation failed', {
        errors: [{ path: 'url', message: 'URL must use https' }],
      }),
    );
    renderAt('/endpoints', api.fetch);
    const form = await openForm(user);

    await fillAndCreate(user, form, { url: 'http://hooks.acme.test/in' });

    expect(await within(form).findByText('URL must use https')).toBeDefined();
    expect(
      (within(form).getByLabelText(/^URL/) as HTMLInputElement).value,
    ).toBe('http://hooks.acme.test/in');
    expect(screen.queryByRole('dialog', { name: 'Signing secret' })).toBeNull();
  });

  it('explains on the URL field why its host is not allowed', async () => {
    const user = userEvent.setup();
    api.failNext(
      'POST',
      '/v1/endpoints',
      problem(422, 'URL not allowed', {
        code: 'URL_NOT_ALLOWED',
        detail: '169.254.169.254 is link-local',
        errors: [{ path: 'url', message: '169.254.169.254 is link-local' }],
      }),
    );
    renderAt('/endpoints', api.fetch);
    const form = await openForm(user);

    await fillAndCreate(user, form, { url: 'https://169.254.169.254/' });

    expect(
      await within(form).findByText('169.254.169.254 is link-local'),
    ).toBeDefined();
  });

  it('says the creation failed on any other error, and keeps the form open', async () => {
    const user = userEvent.setup();
    api.failNext(
      'POST',
      '/v1/endpoints',
      problem(500, 'Internal Server Error'),
    );
    renderAt('/endpoints', api.fetch);
    const form = await openForm(user);

    await fillAndCreate(user, form, { url: 'https://hooks.acme.test/in' });

    expect((await within(form).findByRole('alert')).textContent).toMatch(
      /could not create the endpoint/i,
    );
    expect(screen.getByRole('dialog', { name: 'New endpoint' })).toBe(form);
  });

  describe('on a phone', () => {
    // jsdom has no layout: the class is what makes MUI's dialog fill the screen.
    const fillsTheScreen = (dialog: HTMLElement) =>
      dialog.classList.contains(dialogClasses.paperFullScreen);

    it('takes the whole screen for the form and for the secret', async () => {
      const user = userEvent.setup();
      renderAt('/endpoints', api.fetch, { viewportWidth: 375 });

      const form = await openForm(user);
      expect(fillsTheScreen(form)).toBe(true);
      await fillAndCreate(user, form, { url: 'https://hooks.acme.test/in' });

      const secret = await screen.findByRole('dialog', {
        name: 'Signing secret',
      });
      expect(fillsTheScreen(secret)).toBe(true);
    });

    it('stays a centered dialog on a wide screen', async () => {
      const user = userEvent.setup();
      renderAt('/endpoints', api.fetch, { viewportWidth: 1280 });

      expect(fillsTheScreen(await openForm(user))).toBe(false);
    });
  });
});
