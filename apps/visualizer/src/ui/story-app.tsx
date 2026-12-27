import type { ComponentProps } from 'react';
import { App } from '../app.js';
import { useUiSelector } from './store.js';

/** The page's story. Another key is another `App`, so skipping starts one anew. */
export function StoryApp(props: ComponentProps<typeof App>) {
  const isSkipped = useUiSelector(({ intro }) => intro.isSkipped);
  return <App key={isSkipped ? 'after a skip' : 'first'} {...props} />;
}
