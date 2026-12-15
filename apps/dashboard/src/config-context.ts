import { createContext, useContext } from 'react';
import type { DashboardConfig } from './config.js';

export const ConfigContext = createContext<DashboardConfig | null>(null);

/** The dashboard's settings, for a component inside `Root`. */
export function useConfig(): DashboardConfig {
  const config = useContext(ConfigContext);
  if (config === null) {
    throw new Error('useConfig() is used outside Root');
  }
  return config;
}
