import type { CSSProperties } from 'react';
import { PALETTE } from '../tuning/palette.js';
import { latencyText, rateText, shareText } from './number-text.js';
import { type UiState, useUiSelector } from './store.js';

const BAR: CSSProperties = {
  display: 'flex',
  flexWrap: 'wrap',
  alignItems: 'center',
  gap: '12px 32px',
  padding: '12px 16px',
  background: PALETTE.night,
  color: PALETTE.label,
  fontFamily: 'system-ui, sans-serif',
};

const LABEL: CSSProperties = {
  padding: '4px 10px',
  border: `1px solid ${PALETTE.labelMuted}`,
  borderRadius: 999,
  color: PALETTE.label,
  fontSize: 13,
  fontWeight: 600,
};

const NUMBERS: CSSProperties = {
  display: 'flex',
  flexWrap: 'wrap',
  alignItems: 'flex-end',
  gap: '12px 32px',
  margin: 0,
};

/** How the system is doing, over the scene. */
export function TopBar() {
  return (
    <header style={BAR}>
      <span style={LABEL}>Simulated</span>
      <dl style={NUMBERS}>
        <Stat name="Waiting" text={({ numbers }) => String(numbers.waiting)} />
        <Stat
          name="Dead letters"
          text={({ numbers }) => String(numbers.dead)}
        />
        <Stat
          name="Delivered per second"
          text={({ numbers }) => rateText(numbers.deliveredPerSecond)}
        />
        <Stat
          name="Finished deliveries that got through"
          text={({ numbers }) => shareText(numbers.successRate)}
        />
        <Stat
          name="Response time, all endpoints (p95)"
          text={({ numbers }) => latencyText(numbers.latencyMs)}
        />
      </dl>
    </header>
  );
}

/**
 * One number. It selects the finished text and not the value behind it, so it
 * renders again only when there is something else to read.
 */
function Stat({
  name,
  text,
}: {
  name: string;
  text: (state: UiState) => string;
}) {
  const value = useUiSelector(text);
  return (
    <div>
      <dt style={{ color: PALETTE.labelMuted, fontSize: 13 }}>{name}</dt>
      <dd
        style={{
          margin: 0,
          fontSize: 20,
          fontWeight: 600,
          lineHeight: 1.2,
          // Every digit as wide as the others, or the number would shake.
          fontVariantNumeric: 'tabular-nums',
        }}
      >
        {value}
      </dd>
    </div>
  );
}
