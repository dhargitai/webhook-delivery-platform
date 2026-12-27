import { type CSSProperties, useEffect, useRef, useState } from 'react';
import { useDispatch } from 'react-redux';
import { CHAOS } from '../tuning/chaos.js';
import { PALETTE } from '../tuning/palette.js';
import {
  allRepaired,
  behaviourChosen,
  somethingBroken,
} from './behaviours-slice.js';
import { ENDPOINTS } from './endpoints.js';
import { introConfirmed } from './intro-slice.js';
import { pauseToggled } from './pause-slice.js';
import { endpointSelected } from './selection-slice.js';
import { useUiSelector } from './store.js';

const SECTION: CSSProperties = {
  padding: 16,
  background: PALETTE.night,
  color: PALETTE.label,
  font: '400 14px/1.4 system-ui, sans-serif',
};

const MAIN_BUTTON: CSSProperties = {
  // Wide enough for both of its texts, so that it stays where it is.
  minWidth: 170,
  height: 44,
  border: 0,
  borderRadius: 8,
  background: PALETTE.label,
  color: PALETTE.night,
  font: '600 16px/1 system-ui, sans-serif',
  cursor: 'pointer',
};

const PAUSE: CSSProperties = {
  ...MAIN_BUTTON,
  minWidth: 88,
  border: `1px solid ${PALETTE.controlEdge}`,
  background: 'transparent',
  color: PALETTE.label,
};

const TOGGLE: CSSProperties = {
  height: 44,
  padding: 0,
  border: 0,
  background: 'none',
  color: PALETTE.label,
  font: '400 15px/1 system-ui, sans-serif',
  textDecoration: `underline ${PALETTE.labelMuted}`,
  textUnderlineOffset: 4,
  cursor: 'pointer',
};

const ROWS: CSSProperties = {
  // As many columns as fit, and never one wider than a phone.
  gridTemplateColumns: 'repeat(auto-fit, minmax(min(100%, 394px), 1fr))',
  // Much wider than the gap inside a row, so that a name is seen to belong to
  // the buttons after it and not to those before it.
  gap: '16px 40px',
  marginTop: 16,
};

const NAME: CSSProperties = {
  display: 'block',
  padding: 0,
  border: 0,
  background: 'none',
  color: 'inherit',
  font: 'inherit',
  textDecoration: `underline ${PALETTE.roof}`,
  textUnderlineOffset: 3,
  cursor: 'pointer',
};

/** Where a visitor breaks the endpoints, and repairs them. */
export function ChaosControls() {
  const dispatch = useDispatch();
  const [isOpen, setIsOpen] = useState(false);
  const isBroken = useUiSelector(({ behaviours }) =>
    Object.values(behaviours).some((behaviour) => behaviour !== 'healthy'),
  );

  const isPaused = useUiSelector((state) => state.isPaused);
  const introStep = useUiSelector(({ intro }) => intro.step);

  // The cards of the introduction had the focus. When the last one goes, Tab
  // would start again at the top of the page.
  const main = useRef<HTMLButtonElement>(null);
  const hadIntro = useRef(introStep !== null);
  useEffect(() => {
    if (hadIntro.current && introStep === null) {
      main.current?.focus({ preventScroll: true });
    }
    hadIntro.current = introStep !== null;
  }, [introStep]);

  // The last card says to break something, so there it can be done.
  const canBreak = introStep === null || introStep === 'traffic';

  const onMain = () => {
    if (introStep !== null) dispatch(introConfirmed());
    dispatch(isBroken ? allRepaired() : somethingBroken());
  };

  return (
    <section aria-label="Endpoints" style={SECTION}>
      <div style={{ display: 'flex', flexWrap: 'wrap', gap: '4px 12px' }}>
        <button
          ref={main}
          type="button"
          style={
            canBreak
              ? MAIN_BUTTON
              : { ...MAIN_BUTTON, opacity: 0.3, cursor: 'default' }
          }
          disabled={!canBreak}
          onClick={onMain}
        >
          {canBreak && isBroken ? 'Repair' : 'Break something'}
        </button>
        <button
          type="button"
          disabled={introStep !== null}
          style={{ ...PAUSE, opacity: introStep === null ? 1 : 0.3 }}
          onClick={() => dispatch(pauseToggled())}
        >
          {isPaused ? 'Play' : 'Pause'}
        </button>
        <button
          type="button"
          className="only-narrow"
          aria-expanded={isOpen}
          aria-controls="endpoint-rows"
          style={TOGGLE}
          onClick={() => setIsOpen(!isOpen)}
        >
          Choose what breaks
        </button>
      </div>
      <div
        id="endpoint-rows"
        className={isOpen ? 'endpoint-rows' : 'endpoint-rows is-folded'}
        style={ROWS}
      >
        {ENDPOINTS.map((endpoint) => (
          <EndpointRow
            key={endpoint.id}
            {...endpoint}
            disabled={introStep !== null}
          />
        ))}
      </div>
      <p
        style={{ margin: '24px 0 0', color: PALETTE.labelMuted, fontSize: 13 }}
      >
        The traffic is simulated, and time is compressed: the platform itself
        waits from seconds to hours between two attempts.
      </p>
    </section>
  );
}

function EndpointRow({
  id,
  name,
  disabled,
}: {
  id: string;
  name: string;
  /** During the introduction, which is not to be disturbed. */
  disabled: boolean;
}) {
  const dispatch = useDispatch();
  const chosen = useUiSelector(({ behaviours }) => behaviours[id]);
  const circuit = useUiSelector(({ circuits }) => circuits[id] ?? 'closed');

  return (
    <div
      role="group"
      aria-label={name}
      style={{
        display: 'flex',
        flexWrap: 'wrap',
        alignItems: 'center',
        gap: '4px 12px',
      }}
    >
      {/* As wide as the longest name, so that the buttons line up. */}
      <div style={{ width: 144, whiteSpace: 'nowrap' }}>
        {/* The same as a click on its building, which needs a mouse. */}
        <button
          type="button"
          style={NAME}
          disabled={disabled}
          onClick={() => dispatch(endpointSelected(id))}
        >
          {name}
        </button>
        <div style={{ color: PALETTE.labelMuted, fontSize: 13 }}>
          circuit {circuit.replace('_', '-')}
        </div>
      </div>
      <div style={{ display: 'flex' }}>
        {CHAOS.behaviours.map((behaviour) => (
          <button
            key={behaviour}
            type="button"
            aria-pressed={behaviour === chosen}
            disabled={disabled}
            style={{
              height: 32,
              padding: '0 10px',
              border: `1px solid ${PALETTE.controlEdge}`,
              background: behaviour === chosen ? PALETTE.roof : 'transparent',
              color:
                behaviour === chosen ? PALETTE.capsuleTest : PALETTE.labelMuted,
              font: 'inherit',
              cursor: disabled ? 'default' : 'pointer',
              opacity: disabled ? 0.6 : 1,
            }}
            onClick={() =>
              dispatch(behaviourChosen({ endpointId: id, behaviour }))
            }
          >
            {behaviour}
          </button>
        ))}
      </div>
    </div>
  );
}
