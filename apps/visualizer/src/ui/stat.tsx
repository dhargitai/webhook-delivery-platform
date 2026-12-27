import { PALETTE } from '../tuning/palette.js';
import { type UiState, useUiSelector } from './store.js';

/**
 * One number, inside a `dl`. It selects the finished text and not the value
 * behind it, so it renders again only when there is something else to read.
 */
export function Stat({
  name,
  text,
  isOnlyWide = false,
}: {
  name: string;
  text: (state: UiState) => string;
  /** Left out on a phone, where there is no room for it. */
  isOnlyWide?: boolean;
}) {
  const value = useUiSelector(text);
  return (
    <div className={isOnlyWide ? 'only-wide' : undefined}>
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
