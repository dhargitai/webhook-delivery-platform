import type { FailureReason, ParkReason } from '../contract/viz-event.js';
import type { AttemptLine, CapsuleNow } from '../playback/capsule-histories.js';
import { PALETTE } from '../tuning/palette.js';
import { ENDPOINTS, SENDERS } from './endpoints.js';
import { latencyText } from './number-text.js';
import { SidePanel } from './side-panel.js';
import { useUiSelector } from './store.js';

/** The story of the chosen capsule, as far as the scene has shown it. */
export function CapsulePanel() {
  const details = useUiSelector(({ capsule }) => capsule);
  if (details === null) return null;
  const { history, tenthsLeft } = details;
  const { eventType, tenantId, endpointId, attempts, now } = history;
  return (
    <SidePanel
      title={eventType ?? 'Webhook'}
      subtitle={`from ${nameIn(SENDERS, tenantId)} to ${nameIn(ENDPOINTS, endpointId)}`}
    >
      <p
        style={{
          margin: '16px 0 0',
          fontWeight: 600,
          // Every digit as wide as the others, or the countdown would shake.
          fontVariantNumeric: 'tabular-nums',
        }}
      >
        {nowText(now, tenthsLeft)}
      </p>
      {attempts.length > 0 && (
        <ol
          aria-label="Attempts"
          style={{ margin: '10px 0 0', paddingLeft: 22 }}
        >
          {attempts.map((line, i) => (
            <li
              key={i}
              value={line.attempt}
              style={{
                padding: '2px 0',
                color:
                  line.reason === undefined
                    ? PALETTE.capsuleAccepted
                    : PALETTE.label,
              }}
            >
              {attemptText(line)}
            </li>
          ))}
        </ol>
      )}
    </SidePanel>
  );
}

const nameIn = (list: readonly { id: string; name: string }[], id: string) =>
  list.find((item) => item.id === id)?.name ?? id;

/** Why it was put aside without using up an attempt. */
const PARKED: Record<ParkReason, string> = {
  circuit_open: 'Circuit open',
  concurrency_cap: 'Receiver busy',
  rate_limited: 'Receiver busy',
};

function nowText(now: CapsuleNow, tenthsLeft: number): string {
  const left = `${(tenthsLeft / 10).toFixed(1)} s`;
  switch (now.is) {
    case 'on its way':
      return `On its way, attempt ${now.attempt}`;
    case 'failed':
      return `Attempt ${now.attempt} failed`;
    case 'waiting':
      return now.for === 'retry'
        ? `Waiting, attempt ${now.attempt} in ${left}`
        : `${PARKED[now.for]}, checked again in ${left}`;
    case 'delivered':
      return `Delivered at attempt ${now.attempt}`;
    case 'dead':
      return `Gave up after ${now.attempts} attempts`;
  }
}

/** Why there was no answer that counts, for all but `http_error`. */
const REASONS: Record<Exclude<FailureReason, 'http_error'>, string> = {
  redirect: 'Redirected elsewhere',
  response_too_large: 'Answer too large',
  connect_timeout: 'Could not connect',
  timeout: 'Timed out',
  network_error: 'No answer',
  ssrf_blocked: 'Address not allowed',
  invalid_url: 'Address not valid',
  circuit_open: 'Not sent, circuit open',
};

function attemptText({ reason, status, latencyMs }: AttemptLine): string {
  // Nobody was asked, so it took no time.
  if (reason === 'circuit_open') return REASONS[reason];
  const answer =
    reason === undefined || reason === 'http_error'
      ? `HTTP ${status ?? 'error'}`
      : REASONS[reason];
  return `${answer}, ${latencyText(latencyMs)}`;
}
