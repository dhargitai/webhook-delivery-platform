import { useSyncExternalStore } from 'react';

const query = () => window.matchMedia('(prefers-reduced-motion: reduce)');

/** Whether the visitor's system asks for less motion right now. */
export function prefersReducedMotion(): boolean {
  return query().matches;
}

function subscribe(onChange: () => void): () => void {
  const setting = query();
  setting.addEventListener('change', onChange);
  return () => setting.removeEventListener('change', onChange);
}

/** The same for a component, which renders again when the setting changes. */
export function useReducedMotion(): boolean {
  return useSyncExternalStore(subscribe, prefersReducedMotion);
}
