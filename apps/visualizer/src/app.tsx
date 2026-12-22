import { useState } from 'react';
import { EventList } from './event-list.js';
import { retrySchedule } from './simulator/retry-schedule.js';

// A first guess: the whole schedule fits in about two minutes. Step 0.7 picks
// the real one, with traffic to watch.
const INITIAL_TIME_SCALE = 600;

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

export function App() {
  const [timeScale, setTimeScale] = useState(INITIAL_TIME_SCALE);

  return (
    <main>
      <h1>Webhook visualizer</h1>
      <p>Simulated traffic, with time compressed.</p>
      <label>
        Time scale{' '}
        <input
          type="range"
          min={10}
          max={2000}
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
      <EventList />
    </main>
  );
}
