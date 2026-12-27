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
import { introConfirmed, introPlayed, introSkipped } from './intro-slice.js';
import { createStore } from './store.js';
import { storyStarted } from './story-started.js';

afterEach(cleanup);

function setUp({ intro = false } = {}) {
  const store = createStore({ intro });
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

  it('waits until the introduction is over', () => {
    const store = setUp({ intro: true });
    const buttons = () => [
      screen.getByRole('button', { name: 'Break something' }),
      row('Clinic Calendar').getByRole('button', { name: 'slow' }),
      row('Clinic Calendar').getByRole('button', { name: 'Clinic Calendar' }),
    ];
    const disabled = () =>
      buttons().map((button) => button.hasAttribute('disabled'));
    expect(disabled()).toEqual([true, true, true]);

    act(() => {
      store.dispatch(introSkipped());
    });

    expect(disabled()).toEqual([false, false, false]);
  });

  it('takes the last card at its word, and starts with something broken', () => {
    const store = setUp({ intro: true });
    act(() => {
      store.dispatch(introConfirmed());
      for (let card = 0; card < 4; card++) {
        store.dispatch(introConfirmed());
        store.dispatch(introPlayed());
      }
    });
    expect(store.getState().intro.step).toBe('traffic');

    press(screen.getByRole('button', { name: 'Break something' }));

    expect(store.getState().intro).toMatchObject({
      step: null,
      isSkipped: false,
    });
    expect(chosen().filter((name) => name !== 'healthy')).toEqual(['down']);
  });

  it('folds and unfolds the rows with a button, which only a phone shows', () => {
    setUp();
    // Hidden here by the stylesheet's own rule, as on any wide screen.
    const toggle = screen.getByRole('button', {
      name: 'Choose what breaks',
      hidden: true,
    });
    const rows = document.getElementById(
      toggle.getAttribute('aria-controls') ?? '',
    );
    expect(rows?.contains(screen.getAllByRole('group')[0] ?? null)).toBe(true);
    expect(toggle.getAttribute('aria-expanded')).toBe('false');
    expect(rows?.className).toBe('endpoint-rows is-folded');

    press(toggle);

    expect(toggle.getAttribute('aria-expanded')).toBe('true');
    expect(rows?.className).toBe('endpoint-rows');
  });

  it('pauses and plays with one button, but not during the introduction', () => {
    const store = setUp();
    press(screen.getByRole('button', { name: 'Pause' }));
    expect(store.getState().isPaused).toBe(true);
    press(screen.getByRole('button', { name: 'Play' }));
    expect(store.getState().isPaused).toBe(false);
    cleanup();

    setUp({ intro: true });
    const pause = screen.getByRole('button', { name: 'Pause' });
    expect(pause.hasAttribute('disabled')).toBe(true);
  });

  it('gets the focus when the introduction is over, which had it', () => {
    const store = setUp({ intro: true });
    expect(document.activeElement).toBe(document.body);

    act(() => {
      store.dispatch(introSkipped());
    });

    expect(document.activeElement).toBe(
      screen.getByRole('button', { name: 'Break something' }),
    );
  });

  it('leaves the focus alone on a page without an introduction', () => {
    setUp();

    expect(document.activeElement).toBe(document.body);
  });
});
