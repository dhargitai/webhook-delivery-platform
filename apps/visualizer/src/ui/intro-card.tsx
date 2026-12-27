import { MAX_ATTEMPTS } from '@wdp/core/retry-policy';
import {
  type CSSProperties,
  type ReactNode,
  useEffect,
  useLayoutEffect,
  useRef,
} from 'react';
import { useDispatch } from 'react-redux';
import { INTRO_STEPS, type IntroStep } from '../playback/intro.js';
import { INTRO } from '../tuning/intro.js';
import { PALETTE } from '../tuning/palette.js';
import { introConfirmed, introSkipped } from './intro-slice.js';
import { useUiSelector } from './store.js';

interface Card {
  text: ReactNode;
  button: string;
  /** What it points at in the scene, by the ids of the layout. */
  about: readonly string[];
}

const EVERYONE = [INTRO.sender, ...INTRO.receivers];

export const CARDS: Record<IntroStep, Card> = {
  welcome: {
    text: (
      <>
        This platform is like a post office for software. The Bakery is a{' '}
        <strong>sender</strong>. Its Kitchen and Accounts are{' '}
        <strong>receivers</strong>, or endpoints to developers.
      </>
    ),
    button: 'Next',
    about: EVERYONE,
  },
  send: {
    text: 'When the Bakery sends a message, such as a new order, every receiver that subscribed to it gets a copy.',
    button: 'Send it',
    about: EVERYONE,
  },
  problem: {
    text: 'Sometimes a receiver can’t take a message. Then the message waits, and is sent again later.',
    button: 'Show me',
    about: [INTRO.troubled],
  },
  again: {
    text: 'It’s tried again and again. We don’t show every trip to the building, only the stripes: each one is a failed attempt. If an attempt succeeds, great. If not, the message stays in the loop.',
    button: 'Fast forward',
    about: ['loop'],
  },
  dead: {
    text: `After ${MAX_ATTEMPTS} failed attempts, the platform stops trying. The message goes to the dead letters, where it can be looked at and sent again.`,
    button: 'Next',
    about: ['bin'],
  },
  traffic: {
    text: 'From here on you’ll see simulated traffic from three senders. Try breaking a receiver.',
    button: 'Start',
    about: [],
  },
};

const BUTTON: CSSProperties = {
  height: 40,
  padding: '0 18px',
  border: 0,
  borderRadius: 8,
  background: PALETTE.label,
  color: PALETTE.night,
  font: '600 15px/1 system-ui, sans-serif',
  cursor: 'pointer',
};

const SKIP: CSSProperties = {
  ...BUTTON,
  padding: 0,
  background: 'none',
  color: PALETTE.labelMuted,
  fontWeight: 400,
};

/**
 * At the side of the scene, where it covers nothing that it talks about. On a
 * phone that is below it.
 */
const PLACE = `
.intro-card { top: 12px; right: 12px; width: 320px; }
@media (max-width: 700px) {
  .intro-card { top: auto; bottom: 12px; left: 12px; width: auto; }
}`;

/** The card of the introduction, for as long as one waits for the visitor. */
export function IntroCard() {
  const step = useUiSelector(({ intro }) =>
    intro.mode === 'card' ? intro.step : null,
  );
  const isOn = useUiSelector(({ intro }) => intro.step !== null);
  const dispatch = useDispatch();
  // Between two cards as well.
  useEffect(() => {
    if (!isOn) return;
    const onKey = ({ key }: KeyboardEvent) => {
      if (key === 'Escape') dispatch(introSkipped());
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [dispatch, isOn]);

  // Each card is a new one, which takes the focus again.
  return step === null ? null : <CardOf key={step} step={step} />;
}

function CardOf({ step }: { step: IntroStep }) {
  const dispatch = useDispatch();
  const card = useRef<HTMLDivElement>(null);
  const { text, button } = CARDS[step];
  const isLast = step === INTRO_STEPS.at(-1);

  useLayoutEffect(() => card.current?.focus({ preventScroll: true }), []);
  return (
    <>
      <style>{PLACE}</style>
      <div
        ref={card}
        role="dialog"
        aria-label="Introduction"
        aria-describedby="intro-text"
        tabIndex={-1}
        className="intro-card"
        style={{
          position: 'absolute',
          // Over the names and the buttons of the scene.
          zIndex: 3,
          boxSizing: 'border-box',
          padding: 20,
          border: `1px solid ${PALETTE.labelMuted}`,
          borderRadius: 10,
          // It has the focus only so that Tab goes on from here.
          outline: 'none',
          background: PALETTE.night,
          color: PALETTE.label,
          font: '400 16px/1.5 system-ui, sans-serif',
        }}
      >
        <div style={{ color: PALETTE.labelMuted, fontSize: 13 }}>
          {INTRO_STEPS.indexOf(step) + 1} of {INTRO_STEPS.length}
        </div>
        <p id="intro-text" style={{ margin: '6px 0 16px' }}>
          {text}
        </p>
        <div style={{ display: 'flex', alignItems: 'center', gap: 18 }}>
          <button
            type="button"
            style={BUTTON}
            onClick={() => dispatch(introConfirmed())}
          >
            {button}
          </button>
          {!isLast && (
            <button
              type="button"
              style={SKIP}
              onClick={() => dispatch(introSkipped())}
            >
              Skip intro
            </button>
          )}
        </div>
      </div>
    </>
  );
}
