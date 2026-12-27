import still from '../still.webp';
import { NAME } from '../tuning/page.js';
import { PALETTE } from '../tuning/palette.js';
import { PageFooter } from './page-footer.js';
import { CARDS } from './intro-card.js';
import { useUiSelector } from './store.js';

/** The cards that also make sense without a scene that moves, in this order. */
const TEXTS = [CARDS.welcome, CARDS.send, CARDS.problem, CARDS.dead];

/** What there is to see and to read where the scene cannot be shown. */
export function StillPage({ onRetry }: { onRetry: () => void }) {
  const cannotDraw = useUiSelector(({ view }) => view === 'cannotDraw');
  return (
    <>
      <main
        style={{
          padding: 16,
          background: PALETTE.night,
          color: PALETTE.label,
          font: '400 16px/1.5 system-ui, sans-serif',
        }}
      >
        <h1 style={{ margin: 0, fontSize: 24 }}>{NAME}</h1>
        <p style={{ color: PALETTE.labelMuted }}>
          {cannotDraw
            ? 'The moving scene needs WebGL, which is missing or switched off in this browser. This is what it looks like.'
            : 'The moving scene has stopped working. This is what it looks like.'}
        </p>
        <img
          src={still}
          alt="A miniature post office at night. Tubes lead from three senders through a sorting machine to six receivers. One receiver has a red lamp, and its capsules circle in a waiting loop."
          style={{ display: 'block', width: '100%', maxWidth: 1100 }}
        />
        <div style={{ maxWidth: 640 }}>
          {TEXTS.map(({ text, button }, index) => (
            <p key={`${index} ${button}`}>{text}</p>
          ))}
        </div>
        <button
          type="button"
          style={{
            height: 44,
            padding: '0 20px',
            border: 0,
            borderRadius: 8,
            background: PALETTE.label,
            color: PALETTE.night,
            font: '600 16px/1 system-ui, sans-serif',
            cursor: 'pointer',
          }}
          onClick={onRetry}
        >
          Try again
        </button>
      </main>
      <PageFooter />
    </>
  );
}
