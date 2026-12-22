import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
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

  it('lists the first 50 events of a seed, and others for another seed', () => {
    render(<App />);
    const lines = () =>
      screen.getAllByRole('listitem').map((line) => line.textContent);
    const first = lines();

    fireEvent.change(screen.getByRole('spinbutton', { name: /seed/i }), {
      target: { value: '2' },
    });

    expect(first).toHaveLength(50);
    expect(first[0]).toContain('event.published');
    expect(lines()).toHaveLength(50);
    expect(lines()).not.toEqual(first);
  });
});
