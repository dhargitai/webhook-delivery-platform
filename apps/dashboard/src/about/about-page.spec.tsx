import { cleanup, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it } from 'vitest';
import {
  combine,
  FakeAboutApi,
  FakeDemoApi,
  FakeEndpointApi,
  renderAt,
  storeSession,
} from '../testing/dashboard-harness.js';

const aboutHeading = () =>
  screen.findByRole('heading', { level: 1, name: 'About this project' });

afterEach(() => {
  cleanup();
  window.sessionStorage.clear();
});

describe('the About page, signed out', () => {
  it.each(['/about', '/'])(
    'shows at %s instead of the sign-in form',
    async (path) => {
      renderAt(path, combine(new FakeAboutApi()));

      expect(await aboutHeading()).toBeDefined();
      expect(screen.queryByRole('textbox', { name: 'Email' })).toBeNull();
    },
  );

  it('keeps every other page behind the sign-in form', async () => {
    renderAt('/endpoints', combine(new FakeAboutApi()));

    expect(await screen.findByRole('textbox', { name: 'Email' })).toBeDefined();
    expect(
      screen.queryByRole('heading', { name: 'About this project' }),
    ).toBeNull();
  });

  it('never asks for the contact address, and says how to see it', async () => {
    const about = new FakeAboutApi();
    renderAt('/about', combine(about));

    expect(
      await screen.findByText(
        'Start the demo from your invite link to see contact details.',
      ),
    ).toBeDefined();
    expect(screen.queryByRole('link', { name: about.email ?? '' })).toBeNull();
    expect(about.requests).toEqual([]);
  });

  it('offers no sign-in, only the way to the source code', async () => {
    renderAt('/about', combine(new FakeAboutApi()));
    await aboutHeading();

    expect(screen.queryByRole('button', { name: /sign in/i })).toBeNull();
    const github = screen.getByRole('link', { name: 'Check it out on GitHub' });
    expect(github.getAttribute('href')).toBe(
      'https://github.com/dhargitai/webhook-delivery-platform',
    );
    expect(
      screen.queryByRole('link', { name: 'Run the demo scenes' }),
    ).toBeNull();
  });

  it('shows the 3D visualization first, right after the introduction', async () => {
    renderAt('/about', combine(new FakeAboutApi()));
    await aboutHeading();

    expect(
      screen
        .getAllByRole('heading', { level: 2 })
        .slice(0, 2)
        .map((heading) => heading.textContent),
    ).toEqual(['3D Visualization', 'Architecture']);
  });

  it.each([
    {
      title: '3D Visualization',
      picture: /miniature post office/i,
      href: '/visualizer/',
      caption:
        'Click on the image to see in animated 3D how the platform works.',
    },
    {
      title: 'Architecture',
      picture: /diagram of the webhook delivery platform/i,
      href: '/architecture/target-architecture.html',
      caption: 'Click on the image to see the full architectural diagram.',
    },
  ])(
    'links the picture under "$title" to $href, and its caption says so',
    async ({ title, picture, href, caption }) => {
      renderAt('/about', combine(new FakeAboutApi()));

      const heading = await screen.findByRole('heading', {
        level: 2,
        name: title,
      });
      const section = within(heading.closest('section') as HTMLElement);
      const link = section
        .getByRole('img', { name: picture })
        .closest('a') as HTMLElement;
      expect(link.getAttribute('href')).toBe(href);
      expect(link.getAttribute('target')).toBe('_blank');
      expect(section.getByText(caption)).toBeDefined();
    },
  );
});

describe('the About page, signed in', () => {
  it('comes first in the navigation', async () => {
    storeSession('tenant-a');
    renderAt('/about', combine(new FakeAboutApi(), new FakeEndpointApi('x')));

    const nav = await screen.findByRole('navigation', { name: 'Main' });
    expect(
      within(nav)
        .getAllByRole('link')
        .map((link) => link.textContent),
    ).toEqual(['About this project', 'Endpoints', 'Delivery log']);
  });

  it('is where / leads', async () => {
    storeSession('tenant-a');
    const { history } = renderAt('/', combine(new FakeAboutApi()));

    expect(await aboutHeading()).toBeDefined();
    expect(history.location.pathname).toBe('/about');
  });

  it('shows the contact address as a mail link', async () => {
    storeSession('tenant-a');
    renderAt('/about', combine(new FakeAboutApi('someone@example.test')));

    const link = await screen.findByRole('link', {
      name: 'someone@example.test',
    });
    expect(link.getAttribute('href')).toBe('mailto:someone@example.test');
    // Masked, so no session recording (Microsoft Clarity) holds the address.
    expect(link.getAttribute('data-clarity-mask')).toBe('true');
  });

  it('shows no contact when the deployment has none', async () => {
    storeSession('tenant-a');
    const about = new FakeAboutApi(null);
    renderAt('/about', combine(about));

    await aboutHeading();
    await waitFor(() => expect(about.requests).toHaveLength(1));
    expect(screen.queryByRole('heading', { name: 'Contact' })).toBeNull();
    expect(
      screen.queryByText(
        'Start the demo from your invite link to see contact details.',
      ),
    ).toBeNull();
  });

  it('leads a guest on to the Demo page, from the top and from the scenes', async () => {
    storeSession('guest-1', { guest: true });
    const { history } = renderAt(
      '/about',
      combine(new FakeAboutApi(), new FakeDemoApi()),
    );

    const buttons = await screen.findAllByRole('link', {
      name: 'Run the demo scenes',
    });
    expect(buttons).toHaveLength(2);
    await userEvent.click(buttons[1] as HTMLElement);

    expect(
      await screen.findByRole('button', { name: 'Run scene 1' }),
    ).toBeDefined();
    expect(history.location.pathname).toBe('/demo');
  });

  it('tells a tenant user who is not a guest where scene runs come from', async () => {
    storeSession('tenant-a');
    renderAt('/about', combine(new FakeAboutApi()));

    expect(
      await screen.findByText(
        'Scene runs are open to visitors who come through an invite link.',
      ),
    ).toBeDefined();
    expect(
      screen.queryByRole('link', { name: 'Run the demo scenes' }),
    ).toBeNull();
  });
});

describe('the About page content', () => {
  it.each([
    'The problem it solves',
    'What it guarantees, measured',
    'Why the design matters to a business',
    'Try it in 3 minutes',
    'How it was built',
    'Known limits and next steps',
    'Tech stack',
    'Read more',
  ])('has a "%s" section', async (title) => {
    renderAt('/about', combine(new FakeAboutApi()));

    expect(
      await screen.findByRole('heading', { level: 2, name: title }),
    ).toBeDefined();
  });

  it('names its author', async () => {
    renderAt('/about', combine(new FakeAboutApi()));

    expect(
      await screen.findByText(/a portfolio project by David Hargitai/i),
    ).toBeDefined();
  });

  it.each([
    ['Project overview', '/architecture/index.html'],
    ['System architecture', '/architecture/target-architecture.html'],
    ['One event, from POST to receiver', '/architecture/event-path.html'],
    ['Lifecycle of one delivery job', '/architecture/delivery-lifecycle.html'],
    ['Circuit breaker of one endpoint', '/architecture/circuit-breaker.html'],
    [
      'Source code on GitHub',
      'https://github.com/dhargitai/webhook-delivery-platform',
    ],
  ])('links "%s" to %s, in a new tab', async (name, href) => {
    renderAt('/about', combine(new FakeAboutApi()));

    const link = await screen.findByRole('link', { name });
    expect(link.getAttribute('href')).toBe(href);
    expect(link.getAttribute('target')).toBe('_blank');
    expect(link.getAttribute('rel')).toContain('noopener');
  });
});
