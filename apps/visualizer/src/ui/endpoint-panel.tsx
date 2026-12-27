import { NO_NUMBERS, type Numbers } from '../playback/story-numbers.js';
import { ENDPOINTS } from './endpoints.js';
import { latencyText, rateText, shareText } from './number-text.js';
import { chosenId } from './selection-slice.js';
import { SidePanel } from './side-panel.js';
import { Stat } from './stat.js';
import { type UiState, useUiSelector } from './store.js';

/** The details of the chosen endpoint. */
export function EndpointPanel() {
  const selected = useUiSelector(({ selection }) =>
    chosenId(selection, 'endpoint'),
  );
  const endpoint = ENDPOINTS.find(({ id }) => id === selected);
  return endpoint === undefined ? null : <Details {...endpoint} />;
}

function Details({ id, name }: { id: string; name: string }) {
  const behaviour = useUiSelector(({ behaviours }) => behaviours[id]);
  const circuit = useUiSelector(({ circuits }) => circuits[id] ?? 'closed');
  const of = (text: (numbers: Numbers) => string) => (state: UiState) =>
    text(state.numbers.byEndpoint[id] ?? NO_NUMBERS);

  return (
    <SidePanel
      title={name}
      subtitle={`${behaviour}, circuit ${circuit.replace('_', '-')}`}
    >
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
    </SidePanel>
  );
}
