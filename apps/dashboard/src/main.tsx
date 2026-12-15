import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { loadDashboardConfig } from './config.js';
import { Root } from './root.js';

const container = document.getElementById('root');
if (container === null) {
  throw new Error('index.html has no #root element');
}

createRoot(container).render(
  <StrictMode>
    <Root config={loadDashboardConfig(import.meta.env)} />
  </StrictMode>,
);
