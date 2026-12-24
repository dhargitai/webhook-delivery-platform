import { addAfterEffect, addEffect, useThree } from '@react-three/fiber';
import { useEffect, useState } from 'react';
import type { FrameMeter, FrameStats } from '../stats/frame-meter.js';
import { PALETTE } from '../tuning/palette.js';

/** How often the numbers change, in ms: slow enough to read. */
const READ_MS = 500;

/** Goes inside the canvas, and times each of its frames. */
export function FrameTimer({ meter }: { meter: FrameMeter }) {
  const gl = useThree((state) => state.gl);
  useEffect(() => {
    // Before every `useFrame`, and after the scene is drawn.
    const stopBegin = addEffect(() => meter.begin(performance.now()));
    const stopEnd = addAfterEffect(() =>
      meter.end(performance.now(), gl.info.render.calls),
    );
    return () => {
      stopBegin();
      stopEnd();
    };
  }, [meter, gl]);
  return null;
}

/** Goes over the canvas, and shows what the timer measured. */
export function FrameReadout({ meter }: { meter: FrameMeter }) {
  const [stats, setStats] = useState<FrameStats | null>(null);
  useEffect(() => {
    const timer = setInterval(() => setStats(meter.read()), READ_MS);
    return () => clearInterval(timer);
  }, [meter]);
  if (stats === null) return null;

  return (
    <pre
      data-testid="frame-stats"
      style={{
        position: 'absolute',
        left: 12,
        top: 12,
        margin: 0,
        color: PALETTE.label,
        font: '500 12px/1.5 ui-monospace, monospace',
        pointerEvents: 'none',
      }}
    >
      {[
        `${stats.fps.toFixed(0)} fps`,
        `${stats.slowestMs.toFixed(1)} ms slowest frame`,
        `${stats.workMs.toFixed(1)} ms JavaScript per frame`,
        `${stats.drawCalls} draw calls`,
      ].join('\n')}
    </pre>
  );
}
