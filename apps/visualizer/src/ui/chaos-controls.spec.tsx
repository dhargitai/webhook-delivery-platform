import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
  within,
} from '@testing-library/react';
import { Provider } from 'react-redux';
import { afterEach, describe, expect, it } from 'vitest';
import { ShownCircuits } from '../playback/shown-circuits.js';
import { ChaosControls } from './chaos-controls.js';
import { circuitShown } from './circuits-slice.js';
import { createStore } from './store.js';
import { storyStarted } from './story-started.js';

afterEach(cleanup);

function setUp() {
  const store = createStore();
  render(
    <Provider store={store}>
      <ChaosControls />
    </Provider>,
  );
  return store;
}

const row = (name: string) => within(screen.getByRole('group', { name }));
const press = (button: HTMLElement) => fireEvent.click(button);
/** What each endpoint does, as its row shows it. */
const chosen = () =>
  screen
    .getAllByRole('group')
    .map(
      (group) =>
        within(group).getByRole('button', { pressed: true }).textContent,
    );

describe('ChaosControls', () => {
  it('breaks one endpoint with one button, and repairs it with the same', () => {
    setUp();
    expect(chosen()).toEqual(Array(6).fill('healthy'));

    press(screen.getByRole('button', { name: 'Break something' }));
    expect(chosen().filter((name) => name !== 'healthy')).toEqual(['down']);
    expect(
      row('Bakery Accounts').getByRole('button', { pressed: true }).textContent,
    ).toBe('down');

    press(screen.getByRole('button', { name: 'Repair' }));
    expect(chosen()).toEqual(Array(6).fill('healthy'));
    expect(
      screen.getByRole('button', { name: 'Break something' }),
    ).toBeDefined();
  });

  it('offers to repair whatever was broken in the rows, all of it', () => {
    setUp();
    press(row('Clinic Calendar').getByRole('button', { name: 'slow' }));
    press(row('Bookshop Warehouse').getByRole('button', { name: 'flaky' }));

    press(screen.getByRole('button', { name: 'Repair' }));

    expect(chosen()).toEqual(Array(6).fill('healthy'));
  });

  it('is ready to break again once the last row is healthy', () => {
    setUp();
    press(row('Clinic Calendar').getByRole('button', { name: 'down' }));
    press(row('Clinic Calendar').getByRole('button', { name: 'healthy' }));

    expect(screen.queryByRole('button', { name: 'Repair' })).toBeNull();
  });

  it('shows a circuit as its lamp does, and closed in another story', () => {
    const store = setUp();
    // As the page wires them: whatever changes a lamp tells the store.
    const lamps = new ShownCircuits((endpointId, state) =>
      store.dispatch(circuitShown({ endpointId, state })),
    );
    expect(screen.getAllByText('circuit closed')).toHaveLength(6);

    act(() => lamps.show('bakery-accounts', 'open'));
    expect(row('Bakery Accounts').getByText('circuit open')).toBeDefined();
    expect(screen.getAllByText('circuit closed')).toHaveLength(5);

    act(() => lamps.show('bakery-accounts', 'half_open'));
    expect(row('Bakery Accounts').getByText('circuit half-open')).toBeDefined();

    act(() => {
      store.dispatch(storyStarted());
    });
    expect(screen.getAllByText('circuit closed')).toHaveLength(6);
  });
});
