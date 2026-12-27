import { MAX_ATTEMPTS } from '@wdp/core/retry-policy';
import type { Caption } from '../playback/captions.js';
import { PALETTE } from '../tuning/palette.js';
import { ENDPOINTS } from './endpoints.js';
import { useUiSelector } from './store.js';

function captionText({ kind, endpointId }: Caption): string {
  const name =
    ENDPOINTS.find(({ id }) => id === endpointId)?.name ?? 'The endpoint';
  switch (kind) {
    case 'start':
      return 'Each capsule is a webhook on its way to a customer’s endpoint.';
    case 'refused':
      return `${name} refused a delivery. It waits in the loop, then tries again.`;
    case 'opened':
      return `Circuit open: we stopped calling ${name} so it can recover.`;
    case 'stillDown':
      return `${name} is still down. We wait longer before testing it again.`;
    case 'dead':
      return `After ${MAX_ATTEMPTS} failed attempts, a delivery goes to the dead letters.`;
    case 'repaired':
      return 'Repaired. The circuit stays open until a test delivery gets through.';
    case 'back':
      return `${name} is back, and the waiting deliveries go out again.`;
  }
}

/** One line under the scene that explains what just happened in it. */
export function CaptionLine() {
  const text = useUiSelector(({ caption, intro }) =>
    // Its cards do the talking.
    intro.step === null ? captionText(caption) : '',
  );
  return (
    <p
      role="status"
      style={{
        display: 'flex',
        alignItems: 'center',
        boxSizing: 'border-box',
        // Room for the two lines that it takes on a phone, so that nothing below
        // it moves.
        minHeight: 60,
        margin: 0,
        padding: '8px 16px 0',
        background: PALETTE.night,
        color: PALETTE.label,
        font: '400 16px/1.4 system-ui, sans-serif',
      }}
    >
      {text}
    </p>
  );
}
