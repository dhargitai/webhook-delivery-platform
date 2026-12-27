import {
  type CSSProperties,
  type ReactNode,
  useEffect,
  useLayoutEffect,
  useRef,
} from 'react';
import { useDispatch } from 'react-redux';
import { PALETTE } from '../tuning/palette.js';
import { selectionCleared } from './selection-slice.js';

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

/** The details of what is chosen in the scene, beside it. */
export function SidePanel({
  title,
  subtitle,
  children,
}: {
  title: string;
  subtitle: string;
  children: ReactNode;
}) {
  const dispatch = useDispatch();
  const panel = useRef<HTMLElement>(null);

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

  return (
    <aside
      ref={panel}
      tabIndex={-1}
      aria-label={title}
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
          <h2 style={{ margin: 0, fontSize: 16, lineHeight: 1.4 }}>{title}</h2>
          <div style={{ color: PALETTE.labelMuted, fontSize: 13 }}>
            {subtitle}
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
      {children}
    </aside>
  );
}
