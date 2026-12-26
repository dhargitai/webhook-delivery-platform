import type { CSSProperties } from 'react';
import { useDispatch } from 'react-redux';
import { labelsOf } from '../scene/labels.js';
import { WORLD } from '../simulator/world.js';
import { CHAOS } from '../tuning/chaos.js';
import { LAYOUT } from '../tuning/layout.js';
import { PALETTE } from '../tuning/palette.js';
import {
  allRepaired,
  behaviourChosen,
  somethingBroken,
} from './behaviours-slice.js';
import { useUiSelector } from './store.js';

/** Named as in the scene. */
const ENDPOINTS = labelsOf(LAYOUT, WORLD)
  .filter(({ side }) => side === 'receiver')
  .map(({ id, tenant, name }) => ({ id, name: `${tenant} ${name}` }));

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

const ROWS: CSSProperties = {
  display: 'grid',
  // As many columns as fit, and never one wider than a phone.
  gridTemplateColumns: 'repeat(auto-fit, minmax(min(100%, 394px), 1fr))',
  // Much wider than the gap inside a row, so that a name is seen to belong to
  // the buttons after it and not to those before it.
  gap: '16px 40px',
  marginTop: 16,
};

/** Where a visitor breaks the endpoints, and repairs them. */
export function ChaosControls() {
  const dispatch = useDispatch();
  const isBroken = useUiSelector(({ behaviours }) =>
    Object.values(behaviours).some((behaviour) => behaviour !== 'healthy'),
  );

  return (
    <section aria-label="Endpoints" style={SECTION}>
      <button
        type="button"
        style={MAIN_BUTTON}
        onClick={() => dispatch(isBroken ? allRepaired() : somethingBroken())}
      >
        {isBroken ? 'Repair' : 'Break something'}
      </button>
      <div style={ROWS}>
        {ENDPOINTS.map((endpoint) => (
          <EndpointRow key={endpoint.id} {...endpoint} />
        ))}
      </div>
    </section>
  );
}

function EndpointRow({ id, name }: { id: string; name: string }) {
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
        <div>{name}</div>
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
            style={{
              height: 32,
              padding: '0 10px',
              border: `1px solid ${PALETTE.roof}`,
              background: behaviour === chosen ? PALETTE.roof : 'transparent',
              color:
                behaviour === chosen ? PALETTE.capsuleTest : PALETTE.labelMuted,
              font: 'inherit',
              cursor: 'pointer',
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
