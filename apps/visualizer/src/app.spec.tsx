import { render, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { App } from './app.js';

describe('App', () => {
  it('names the page and says its traffic is simulated', () => {
    render(<App />);

    const heading = screen.getByRole('heading', { level: 1 });
    expect(heading.textContent).toBe('Webhook visualizer');
    expect(screen.getByText(/simulated traffic/i)).toBeDefined();
  });
});
