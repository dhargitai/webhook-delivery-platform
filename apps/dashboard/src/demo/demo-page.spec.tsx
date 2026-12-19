import { cleanup, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it } from 'vitest';
import {
  combine,
  FakeDemoApi,
  FakeEndpointApi,
  problem,
  renderAt,
  storeSession,
} from '../testing/dashboard-harness.js';

afterEach(() => {
  cleanup();
  window.sessionStorage.clear();
});

const RUN_TIMEOUT = { timeout: 10_000 };

describe('the Demo page', () => {
  it('shows the Demo link to a guest only', async () => {
    storeSession('guest-1', { guest: true });
    renderAt('/endpoints', combine(new FakeEndpointApi('guest-1')));
    const nav = await screen.findByRole('navigation', { name: 'Main' });
    expect(within(nav).getByRole('link', { name: 'Demo' })).toBeDefined();
    cleanup();

    storeSession('tenant-a');
    renderAt('/endpoints', combine(new FakeEndpointApi('tenant-a')));
    const seededNav = await screen.findByRole('navigation', { name: 'Main' });
    expect(within(seededNav).queryByRole('link', { name: 'Demo' })).toBeNull();
  });

  it('runs a scene, telling the story as it goes, then its verdict', async () => {
    storeSession('guest-1', { guest: true });
    const demo = new FakeDemoApi();
    demo.script({
      narration: [
        'Sent the same event twice with one Idempotency-Key.',
        'The same key with another body answered 422.',
      ],
      outcome: {
        state: 'passed',
        evidence: ['one delivery, received once'],
        reasons: [],
      },
    });
    renderAt('/demo', combine(demo));

    await userEvent.click(
      await screen.findByRole('button', { name: 'Run scene 3' }),
    );

    expect(
      await screen.findByText(
        'Sent the same event twice with one Idempotency-Key.',
      ),
    ).toBeDefined();
    expect(
      await screen.findByText(
        'The same key with another body answered 422.',
        {},
        RUN_TIMEOUT,
      ),
    ).toBeDefined();
    expect(await screen.findByText('PASS', {}, RUN_TIMEOUT)).toBeDefined();
    expect(screen.getByText('one delivery, received once')).toBeDefined();
    expect(demo.started).toEqual([{ tenantId: 'guest-1', scene: 3 }]);
  });

  it('shows a failed verdict with its reasons', async () => {
    storeSession('guest-1', { guest: true });
    const demo = new FakeDemoApi();
    demo.script({
      narration: [],
      outcome: {
        state: 'failed',
        evidence: [],
        reasons: ['0 deliveries, not 1'],
      },
    });
    renderAt('/demo', combine(demo));

    await userEvent.click(
      await screen.findByRole('button', { name: 'Run scene 3' }),
    );

    expect(await screen.findByText('FAIL', {}, RUN_TIMEOUT)).toBeDefined();
    expect(screen.getByText('0 deliveries, not 1')).toBeDefined();
  });

  it('keeps the buttons off while a run plays', async () => {
    storeSession('guest-1', { guest: true });
    const demo = new FakeDemoApi();
    demo.script({ narration: ['The receiver is down.'], outcome: null });
    renderAt('/demo', combine(demo));

    await userEvent.click(
      await screen.findByRole('button', { name: 'Run scene 1' }),
    );

    await screen.findByText('The receiver is down.');
    for (const scene of [1, 2, 3]) {
      expect(
        screen
          .getByRole('button', { name: `Run scene ${scene}` })
          .hasAttribute('disabled'),
      ).toBe(true);
    }
  });

  it("says when another visitor's scene is running", async () => {
    storeSession('guest-1', { guest: true });
    // The busy answer carries a Retry-After header, which problem() does not set.
    const busy = new FakeDemoApi();
    busy.failNext(
      new Response(
        JSON.stringify({ title: 'Conflict', status: 409, code: 'DEMO_BUSY' }),
        {
          status: 409,
          headers: {
            'content-type': 'application/problem+json',
            'retry-after': '42',
          },
        },
      ),
    );
    renderAt('/demo', combine(busy));

    await userEvent.click(
      await screen.findByRole('button', { name: 'Run scene 2' }),
    );

    expect(
      await screen.findByText(
        "Another visitor's scene is running. Try again in 42 s.",
      ),
    ).toBeDefined();
  });

  it("shows the API's message when the guest's quota is used up", async () => {
    storeSession('guest-1', { guest: true });
    const demo = new FakeDemoApi();
    demo.failNext(
      problem(429, 'Too Many Requests', {
        code: 'GUEST_QUOTA_EXCEEDED',
        detail:
          'This guest session has used all its 10 scene runs. Open your invite link again for a fresh one.',
      }),
    );
    renderAt('/demo', combine(demo));

    await userEvent.click(
      await screen.findByRole('button', { name: 'Run scene 1' }),
    );

    expect(
      await screen.findByText(
        'This guest session has used all its 10 scene runs. Open your invite link again for a fresh one.',
      ),
    ).toBeDefined();
  });

  it('calls a run that has played far too long stopped', async () => {
    storeSession('guest-1', { guest: true });
    const demo = new FakeDemoApi();
    demo.script({
      narration: ['The receiver is down.'],
      outcome: null,
      startedAt: new Date(Date.now() - 11 * 60_000).toISOString(),
    });
    renderAt('/demo', combine(demo));

    await userEvent.click(
      await screen.findByRole('button', { name: 'Run scene 1' }),
    );

    expect(
      await screen.findByText(
        'This run seems to have stopped without an outcome. You can start another.',
      ),
    ).toBeDefined();
    expect(
      screen
        .getByRole('button', { name: 'Run scene 1' })
        .hasAttribute('disabled'),
    ).toBe(false);
  });
});
