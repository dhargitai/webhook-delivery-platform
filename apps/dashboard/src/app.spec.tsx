import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { Root } from './root.js';

describe('the dashboard', () => {
  afterEach(cleanup);

  it('mounts inside its providers and asks the user to sign in', () => {
    render(
      <Root
        config={{
          apiUrl: 'http://api.test',
          gatewayUrl: 'http://gateway.test',
        }}
      />,
    );

    expect(screen.getByRole('heading', { name: 'Sign in' })).toBeDefined();
  });
});
