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
import { openInPageSource } from './testing/in-page-source.js';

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
  it('starts the story at the speed it is given', () => {
    render(<App openStory={openInPageSource} startSpeed={0.5} />);
    const speeds = screen.getByRole('group', { name: 'Speed' });

    const pressed = within(speeds).getByRole('button', { pressed: true });
    expect(pressed.textContent).toBe('0.5x');
  });

  it('names the page and says its traffic is simulated', () => {
    render(<App openStory={openInPageSource} />);

    const heading = screen.getByRole('heading', { level: 1 });
    expect(heading.textContent).toBe('Webhook visualizer');
    expect(screen.getByText(/simulated traffic/i)).toBeDefined();
  });

  it('lists the waits at the chosen time scale, up to the dead-letter queue', () => {
    render(<App openStory={openInPageSource} />);

    fireEvent.change(screen.getByRole('slider', { name: /time scale/i }), {
      target: { value: '30' },
    });

    expect(rows()).toEqual([
      ['1', '5 s', '3.5 s'],
      ['2', '30 s', '3.5 s'],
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
      render(<App openStory={openInPageSource} />);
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
      render(<App openStory={openInPageSource} />);
      fireEvent.click(screen.getByRole('checkbox', { name: /only trouble/i }));
      play(5_000);
      expect(lines()).toEqual([]);

      const row = screen.getByRole('group', { name: 'bakery-accounts' });
      fireEvent.click(within(row).getByRole('button', { name: 'down' }));
      play(80_000);

      const text = lines().join('\n');
      expect(text).toContain('attempt.failed');
      expect(text).toContain('delivery.dead_lettered');
      expect(text).not.toContain('event.published');
      expect(lines().every((l) => l.includes('bakery-accounts'))).toBe(true);
    });

    it('shows a circuit open beside the endpoint it belongs to', () => {
      render(<App openStory={openInPageSource} />);
      const row = screen.getByRole('group', { name: 'bakery-accounts' });
      expect(within(row).getByText('circuit closed')).toBeDefined();

      fireEvent.click(within(row).getByRole('button', { name: 'down' }));
      play(12_000);

      expect(within(row).getByText('circuit open')).toBeDefined();
      expect(screen.getAllByText('circuit closed')).toHaveLength(5);
    });

    it('stands still while paused, and plays faster when told to', () => {
      render(<App openStory={openInPageSource} />);
      const speed = screen.getByRole('group', { name: /speed/i });
      const newest = () => Number.parseFloat(lines()[0] ?? '');
      play(5_000);
      const before = lines();

      fireEvent.click(within(speed).getByRole('button', { name: 'pause' }));
      play(10_000);
      expect(lines()).toEqual(before);

      fireEvent.click(within(speed).getByRole('button', { name: '4x' }));
      play(5_000);
      expect(newest()).toBeGreaterThan(23);
      expect(newest()).toBeLessThanOrEqual(25);
    });

    it('keeps its speed when another story starts', () => {
      render(<App openStory={openInPageSource} />);
      const speed = screen.getByRole('group', { name: /speed/i });
      fireEvent.click(within(speed).getByRole('button', { name: 'pause' }));

      fireEvent.change(screen.getByRole('spinbutton', { name: /seed/i }), {
        target: { value: '2' },
      });
      play(10_000);

      expect(lines()).toEqual([]);
    });

    it('replays the dead letter whose button is pressed', () => {
      render(<App openStory={openInPageSource} />);
      fireEvent.click(screen.getByRole('checkbox', { name: /only trouble/i }));
      const row = screen.getByRole('group', { name: 'bakery-accounts' });
      fireEvent.click(within(row).getByRole('button', { name: 'down' }));
      play(70_000);

      const [button] = screen.getAllByRole('button', { name: /^replay dlv-/i });
      if (button === undefined) throw new Error('no dead letter to replay');
      const deliveryId = button.textContent.replace(/^replay /i, '');
      fireEvent.click(button);
      play(200);

      const replayed = lines().filter((l) => l.includes('delivery.replayed'));
      expect(replayed).toHaveLength(1);
      expect(replayed[0]).toContain(`${deliveryId} (rpl-1) to bakery-accounts`);
    });

    it('counts what became of the deliveries, beside their endpoint', () => {
      render(<App openStory={openInPageSource} />);
      const count = (endpointId: string, name: string) =>
        Number.parseInt(
          within(screen.getByRole('group', { name: endpointId })).getByText(
            new RegExp(`^\\d+ ${name}$`),
          ).textContent,
        );
      expect(count('bakery-accounts', 'delivered')).toBe(0);
      play(10_000);
      const delivered = count('bakery-accounts', 'delivered');
      expect(delivered).toBeGreaterThan(3);

      const row = screen.getByRole('group', { name: 'bakery-accounts' });
      fireEvent.click(within(row).getByRole('button', { name: 'down' }));
      play(90_000);

      expect(count('bakery-accounts', 'dead')).toBeGreaterThan(5);
      expect(count('bakery-accounts', 'retrying')).toBeGreaterThan(5);
      // At most the one call that was under way got through.
      expect(count('bakery-accounts', 'delivered')).toBeLessThanOrEqual(
        delivered + 1,
      );
      expect(count('bakery-kitchen', 'dead')).toBe(0);

      fireEvent.change(screen.getByRole('spinbutton', { name: /seed/i }), {
        target: { value: '2' },
      });
      expect(count('bakery-accounts', 'dead')).toBe(0);
    });

    it('starts over with another story when the seed changes', () => {
      render(<App openStory={openInPageSource} />);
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
