import { useState } from 'react';
import { LiveLog } from './live-log.js';
import {
  DEFAULT_TIME_SCALE,
  retrySchedule,
} from './simulator/retry-schedule.js';
import type { OpenStory } from './sources/event-source.js';

const UNITS = [
  { ms: 3_600_000, name: 'h' },
  { ms: 60_000, name: 'min' },
] as const;

/** In the largest unit that fits, to one decimal: "0.5 s", "30 min", "2 h". */
function formatDuration(ms: number): string {
  const unit = UNITS.find((candidate) => ms >= candidate.ms) ?? {
    ms: 1_000,
    name: 's',
  };
  return `${Math.round((ms / unit.ms) * 10) / 10} ${unit.name}`;
}

/** What helps to build the page, below it: only with `?dev=1`. */
export function App({
  openStory,
  startSpeed = 1,
}: {
  openStory: OpenStory;
  /** How fast the story starts, where 1 is normal. */
  startSpeed?: number;
}) {
  const [timeScale, setTimeScale] = useState(DEFAULT_TIME_SCALE);

  return (
    // On white, unlike the page above it.
    <section style={{ padding: 16, background: 'white', color: 'black' }}>
      <h2>Retry schedule</h2>
      <label>
        Time scale{' '}
        <input
          type="range"
          min={10}
          max={8000}
          step={10}
          value={timeScale}
          onChange={(event) => setTimeScale(Number(event.target.value))}
        />
      </label>{' '}
      <output>{timeScale} times faster</output>
      <table>
        <caption>When every attempt fails</caption>
        <thead>
          <tr>
            <th>Failed attempt</th>
            <th>Real wait</th>
            <th>Simulated wait</th>
          </tr>
        </thead>
        <tbody>
          {retrySchedule(timeScale).map(({ attempt, wait }) => (
            <tr key={attempt}>
              <td>{attempt}</td>
              <td>
                {wait ? formatDuration(wait.realMs) : 'dead-letter queue'}
              </td>
              <td>
                {wait ? formatDuration(wait.simulatedMs) : 'dead-letter queue'}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
      <LiveLog
        timeScale={timeScale}
        openStory={openStory}
        startSpeed={startSpeed}
      />
    </section>
  );
}
