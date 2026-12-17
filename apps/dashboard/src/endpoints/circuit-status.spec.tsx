import { act, cleanup, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  FakeEndpointApi,
  problem,
  renderAt,
  storeSession,
} from '../testing/dashboard-harness.js';

const URL = 'https://hooks.acme.test/billing';

/**
 * Moves the fake clock on and lets what it releases settle: the fake API's
 * answers, TanStack Query's notifications and React's renders.
 */
async function advance(ms: number): Promise<void> {
  await act(async () => {
    await vi.advanceTimersByTimeAsync(ms);
  });
}

/** Lets the page load: Testing Library's own waits would run on fake timers. */
async function settle(): Promise<void> {
  for (let i = 0; i < 50; i += 1) {
    if (screen.queryByText(/^Circuit /) !== null) return;
    await advance(10);
  }
}

/** The circuit chip's text, or null when there is none. */
function circuit(): string | null {
  return screen.queryByText(/^Circuit /)?.textContent ?? null;
}

const inSeconds = (seconds: number) =>
  new Date(Date.now() + seconds * 1_000).toISOString();

describe("the endpoint page's circuit", () => {
  let api: FakeEndpointApi;
  let id: string;

  beforeEach(() => {
    vi.useFakeTimers();
    window.sessionStorage.clear();
    storeSession('tenant-a');
    api = new FakeEndpointApi('tenant-a');
    id = api.seed(URL).id;
  });

  afterEach(() => {
    cleanup();
    vi.useRealTimers();
  });

  it('shows a closed circuit', async () => {
    renderAt(`/endpoints/${id}`, api.fetch);
    await settle();

    expect(circuit()).toBe('Circuit closed');
  });

  it('shows an open circuit with when it can reopen, and its level', async () => {
    api.setCircuit(id, { state: 'open', level: 2, open_until: inSeconds(30) });
    renderAt(`/endpoints/${id}`, api.fetch);
    await settle();

    expect(circuit()).toBe('Circuit open, reopens in 30 s');
    expect(
      screen
        .getByText(/^Circuit /)
        .closest('[title]')
        ?.getAttribute('title'),
    ).toBe('Cooldown level 2');
  });

  it('counts down, and shows half-open once the cooldown has passed', async () => {
    // Longer than a poll, so only the countdown can change the chip: the API
    // keeps answering "open" with the same reopening time.
    api.setCircuit(id, { state: 'open', level: 0, open_until: inSeconds(8) });
    renderAt(`/endpoints/${id}`, api.fetch);
    await settle();
    expect(circuit()).toBe('Circuit open, reopens in 8 s');

    await advance(3_000);
    expect(circuit()).toBe('Circuit open, reopens in 5 s');

    await advance(5_000);
    expect(circuit()).toBe('Circuit half-open');
  });

  it('shows a half-open circuit', async () => {
    api.setCircuit(id, {
      state: 'half_open',
      level: 1,
      open_until: inSeconds(-5),
    });
    renderAt(`/endpoints/${id}`, api.fetch);
    await settle();

    expect(circuit()).toBe('Circuit half-open');
  });

  it('shows an unknown circuit while it cannot be read, and the state once it can', async () => {
    api.failNext(
      'GET',
      `/v1/endpoints/${id}/circuit`,
      problem(503, 'Service Unavailable'),
    );
    renderAt(`/endpoints/${id}`, api.fetch);
    await settle();
    expect(circuit()).toBe('Circuit unknown');

    await advance(5_000);
    expect(circuit()).toBe('Circuit closed');
  });

  it('follows the circuit as it changes, every 5 s, without a reload', async () => {
    renderAt(`/endpoints/${id}`, api.fetch);
    await settle();
    expect(circuit()).toBe('Circuit closed');

    api.setCircuit(id, { state: 'open', level: 0, open_until: inSeconds(60) });
    await advance(4_000);
    expect(circuit()).toBe('Circuit closed');
    await advance(1_100);
    expect(circuit()).toMatch(/^Circuit open, reopens in/);

    api.setCircuit(id, { state: 'closed', level: 0, open_until: null });
    await advance(5_000);
    expect(circuit()).toBe('Circuit closed');
  });

  it('shows no circuit for an endpoint that is gone, and the page still shows', async () => {
    api.failNext(
      'GET',
      `/v1/endpoints/${id}/circuit`,
      problem(404, 'Not Found'),
    );
    renderAt(`/endpoints/${id}`, api.fetch);
    for (let i = 0; i < 20; i += 1) await advance(10);

    expect(screen.getByRole('heading', { name: URL })).toBeDefined();
    expect(circuit()).toBeNull();
  });
});
