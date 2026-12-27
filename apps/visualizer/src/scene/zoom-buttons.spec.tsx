import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { VisitorView } from './visitor-view.js';
import { ZoomButtons } from './zoom-buttons.js';

afterEach(cleanup);

describe('ZoomButtons', () => {
  it('offers to reset only a view that was changed', () => {
    render(<ZoomButtons view={new VisitorView(4)} />);
    const reset = () => screen.queryByRole('button', { name: 'Reset' });
    expect(reset()).toBeNull();

    fireEvent.click(screen.getByRole('button', { name: 'Zoom in' }));
    expect(reset()).not.toBeNull();

    fireEvent.click(screen.getByRole('button', { name: 'Reset' }));
    expect(reset()).toBeNull();
  });
});
