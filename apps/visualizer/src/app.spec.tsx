import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
  within,
} from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { App } from './app.js';

afterEach(cleanup);

/** The text of each cell, row by row, without the header. */
function rows(): string[][] {
  return screen
    .getAllByRole('row')
    .slice(1)
    .map((row) =>
      [...row.querySelectorAll('td')].map((cell) => cell.textContent),
    );
}

describe('App', () => {
  it('names the page and says its traffic is simulated', () => {
    render(<App />);

    const heading = screen.getByRole('heading', { level: 1 });
    expect(heading.textContent).toBe('Webhook visualizer');
    expect(screen.getByText(/simulated traffic/i)).toBeDefined();
  });

  it('lists the waits at the chosen time scale, up to the dead-letter queue', () => {
    render(<App />);

    fireEvent.change(screen.getByRole('slider', { name: /time scale/i }), {
      target: { value: '30' },
    });

    expect(rows()).toEqual([
      ['1', '5 s', '0.5 s'],
      ['2', '30 s', '1 s'],
      ['3', '5 min', '10 s'],
      ['4', '30 min', '1 min'],
      ['5', '2 h', '4 min'],
      ['6', '5 h', '10 min'],
      ['7', '10 h', '20 min'],
      ['8', 'dead-letter queue', 'dead-letter queue'],
    ]);
  });

  describe('the live log', () => {
    beforeEach(() => vi.useFakeTimers());
    afterEach(() => vi.useRealTimers());

    const play = (ms: number): void => {
      act(() => {
        vi.advanceTimersByTime(ms);
      });
    };
    const lines = () =>
      screen.queryAllByRole('listitem').map((line) => line.textContent);

    it('plays the story in real time', () => {
      render(<App />);
      expect(lines()).toEqual([]);

      play(5_000);

      expect(lines().join()).toContain('event.published');
      const times = lines().map((line) => Number.parseFloat(line));
      expect(times.length).toBeGreaterThan(5);
      expect(times[0]).toBeGreaterThan(4);
      expect(times[0]).toBeLessThanOrEqual(5);
      expect(times).toEqual([...times].sort((a, b) => b - a));
    });

    it('breaks the endpoint whose button is pressed, and can show only trouble', () => {
      render(<App />);
      fireEvent.click(screen.getByRole('checkbox', { name: /only trouble/i }));
      play(5_000);
      expect(lines()).toEqual([]);

      const row = screen.getByRole('group', { name: 'bakery-accounts' });
      fireEvent.click(within(row).getByRole('button', { name: 'down' }));
      play(60_000);

      const text = lines().join('\n');
      expect(text).toContain('attempt.failed');
      expect(text).toContain('delivery.dead_lettered');
      expect(text).not.toContain('event.published');
      expect(lines().every((l) => l.includes('bakery-accounts'))).toBe(true);
    });

    it('shows a circuit open beside the endpoint it belongs to', () => {
      render(<App />);
      const row = screen.getByRole('group', { name: 'bakery-accounts' });
      expect(within(row).getByText('circuit closed')).toBeDefined();

      fireEvent.click(within(row).getByRole('button', { name: 'down' }));
      play(12_000);

      expect(within(row).getByText('circuit open')).toBeDefined();
      expect(screen.getAllByText('circuit closed')).toHaveLength(5);
    });

    it('starts over with another story when the seed changes', () => {
      render(<App />);
      play(5_000);
      const first = lines();

      fireEvent.change(screen.getByRole('spinbutton', { name: /seed/i }), {
        target: { value: '2' },
      });
      expect(lines()).toEqual([]);
      play(5_000);

      expect(lines().length).toBeGreaterThan(5);
      expect(lines()).not.toEqual(first);
    });
  });
});
