import { configure } from '@testing-library/react';

// A worker's first MUI render (styles, the Data Grid) can take longer than
// Testing Library's default 1 s wait under a full parallel run.
configure({ asyncUtilTimeout: 3000 });
