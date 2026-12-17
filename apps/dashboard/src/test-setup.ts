import { configure } from '@testing-library/react';
import { afterEach } from 'vitest';
import { resetViewport } from './testing/viewport.js';

// A viewport a test set must not size the next test's layout.
afterEach(() => {
  resetViewport();
});

// A file's first MUI render (styles, the Data Grid) can take several seconds
// under a full parallel run, far past Testing Library's default 1 s wait. A
// query that succeeds returns as soon as it does, so passing tests are not
// slowed; only a failure takes longer to report.
configure({ asyncUtilTimeout: 10_000 });
