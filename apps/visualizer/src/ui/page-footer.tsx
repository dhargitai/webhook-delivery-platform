import { PALETTE } from '../tuning/palette.js';

const CODE = 'https://github.com/dhargitai/webhook-delivery-platform';

/** What the page is not, who made it, and where to read how. */
export function PageFooter() {
  return (
    <footer
      style={{
        padding: '8px 16px 24px',
        background: PALETTE.night,
        color: PALETTE.labelMuted,
        font: '400 13px/1.6 system-ui, sans-serif',
      }}
    >
      <div>
        The traffic is simulated, and time is compressed: the platform itself
        waits from seconds to hours between two attempts.
      </div>
      <div>
        Built by David Hargitai.{' '}
        <a href={CODE} style={{ color: PALETTE.label }}>
          Code on GitHub
        </a>
      </div>
    </footer>
  );
}
