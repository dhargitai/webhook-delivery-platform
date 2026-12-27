import { type CSSProperties, useEffect, useLayoutEffect, useRef } from 'react';
import { useDispatch } from 'react-redux';
import { NO_NUMBERS, type Numbers } from '../playback/story-numbers.js';
import { PALETTE } from '../tuning/palette.js';
import { ENDPOINTS } from './endpoints.js';
import { latencyText, rateText, shareText } from './number-text.js';
import { chosenId, selectionCleared } from './selection-slice.js';
import { Stat } from './stat.js';
import { type UiState, useUiSelector } from './store.js';

const PANEL: CSSProperties = {
  // Over the names, which are over the canvas.
  zIndex: 2,
  boxSizing: 'border-box',
  minWidth: 280,
  padding: 16,
  border: `1px solid ${PALETTE.controlEdge}`,
  borderRadius: 8,
  background: PALETTE.night,
  color: PALETTE.label,
  font: '400 14px/1.4 system-ui, sans-serif',
};

const CLOSE: CSSProperties = {
  height: 32,
  padding: '0 10px',
  border: `1px solid ${PALETTE.controlEdge}`,
  borderRadius: 6,
  background: 'transparent',
  color: PALETTE.label,
  font: 'inherit',
  cursor: 'pointer',
};

/** The details of the chosen endpoint, over the scene. */
export function EndpointPanel() {
  const selected = useUiSelector(({ selection }) =>
    chosenId(selection, 'endpoint'),
  );
  const endpoint = ENDPOINTS.find(({ id }) => id === selected);
  return endpoint === undefined ? null : <Details {...endpoint} />;
}

function Details({ id, name }: { id: string; name: string }) {
  const dispatch = useDispatch();
  const panel = useRef<HTMLElement>(null);
  const behaviour = useUiSelector(({ behaviours }) => behaviours[id]);
  const circuit = useUiSelector(({ circuits }) => circuits[id] ?? 'closed');

  // The panel comes before the rows, so whoever opens it from there without a
  // mouse would not find it: the focus goes to it, and back when it closes. After
  // a click in the scene nothing has the focus, and that stays so. A layout
  // effect, because it ends while the panel still exists: later, nobody could
  // tell whether the focus was in it or had moved on.
  useLayoutEffect(() => {
    const element = panel.current;
    const before = document.activeElement;
    if (!(before instanceof HTMLElement) || before === document.body) return;
    // On a phone this also brings it into view.
    element?.focus();
    return () => {
      if (element?.contains(document.activeElement)) {
        before.focus();
      }
    };
  }, []);

  useEffect(() => {
    const onKey = ({ key }: KeyboardEvent) => {
      if (key === 'Escape') dispatch(selectionCleared());
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [dispatch]);

  const of = (text: (numbers: Numbers) => string) => (state: UiState) =>
    text(state.numbers.byEndpoint[id] ?? NO_NUMBERS);

  return (
    <aside
      ref={panel}
      tabIndex={-1}
      aria-label={name}
      className="beside-scene"
      style={PANEL}
    >
      <div
        style={{
          display: 'flex',
          alignItems: 'flex-start',
          justifyContent: 'space-between',
          gap: 12,
        }}
      >
        <div>
          <h2 style={{ margin: 0, fontSize: 16, lineHeight: 1.4 }}>{name}</h2>
          <div style={{ color: PALETTE.labelMuted, fontSize: 13 }}>
            {`${behaviour}, circuit ${circuit.replace('_', '-')}`}
          </div>
        </div>
        <button
          type="button"
          style={CLOSE}
          onClick={() => dispatch(selectionCleared())}
        >
          Close
        </button>
      </div>
      <dl style={{ display: 'grid', gap: 10, margin: '16px 0 0' }}>
        <Stat name="Waiting" text={of(({ waiting }) => String(waiting))} />
        <Stat name="Dead letters" text={of(({ dead }) => String(dead))} />
        <Stat
          name="Delivered per second"
          text={of(({ deliveredPerSecond }) => rateText(deliveredPerSecond))}
        />
        <Stat
          name="Finished deliveries that got through"
          text={of(({ successRate }) => shareText(successRate))}
        />
        <Stat
          name="Response time (p95)"
          text={of(({ latencyMs }) => latencyText(latencyMs))}
        />
      </dl>
    </aside>
  );
}
