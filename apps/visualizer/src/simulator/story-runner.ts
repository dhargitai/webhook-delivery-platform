import type { VizEvent } from '../contract/viz-event.js';
import type { StoryTime } from '../sources/event-source.js';
import type { EndpointBehaviour } from './behaviour.js';
import { Simulator } from './simulator.js';

/** What a viewer can do to a story while it plays. */
export type StoryCommand =
  | {
      type: 'setEndpointBehaviour';
      endpointId: string;
      behaviour: EndpointBehaviour;
    }
  /** Sends a dead letter on its way again. */
  | { type: 'replay'; deliveryId: string }
  /** One event of a tenant, besides any traffic there is. */
  | { type: 'send'; tenantId: string; eventType: string }
  /** Ends the quiet: from now on everyone sends as usual. */
  | { type: 'startTraffic' }
  /** Story time per unit of the viewer's time: 1 is real time, 0 a pause. */
  | { type: 'setSpeed'; speed: number };

/**
 * The most of the viewer's time one tick may cover, in ms. After a laptop's
 * sleep the story goes on from about where it was, instead of telling hours of
 * it at once.
 */
const MAX_STEP_MS = 1_000;

/**
 * Plays a simulated story against the viewer's clock, and carries out commands.
 * It has no timer and reads no clock: whoever owns the timer passes the time
 * in, so a test can play an hour at once.
 */
export class StoryRunner {
  private readonly simulator: Simulator;
  private lastTick: number;
  private storyMs = 0;
  private speed = 1;

  constructor({
    seed,
    timeScale,
    isQuiet,
    startedAt,
  }: {
    seed: number;
    timeScale?: number;
    isQuiet?: boolean;
    /** The viewer's clock at the start, in ms; its zero can be anywhere. */
    startedAt: number;
  }) {
    this.simulator = new Simulator({ seed, timeScale, isQuiet });
    this.lastTick = startedAt;
  }

  /** Where the story was at the last tick, and how fast it goes on. */
  get time(): StoryTime {
    return { now: this.storyMs, speed: this.speed };
  }

  /** What happened since the last tick; `now` is the viewer's clock, in ms. */
  tick(now: number): VizEvent[] {
    // Moves on during a pause too, so that resuming does not jump ahead.
    const elapsed = Math.min(now - this.lastTick, MAX_STEP_MS);
    this.lastTick = now;
    this.storyMs += elapsed * this.speed;
    return this.simulator.advance(this.storyMs);
  }

  handle(command: StoryCommand): void {
    switch (command.type) {
      case 'setEndpointBehaviour':
        this.simulator.setEndpointBehaviour(
          command.endpointId,
          command.behaviour,
        );
        return;
      case 'replay':
        this.simulator.replay(command.deliveryId);
        return;
      case 'send':
        this.simulator.send(command.tenantId, command.eventType);
        return;
      case 'startTraffic':
        this.simulator.startTraffic();
        return;
      case 'setSpeed':
        if (!Number.isFinite(command.speed) || command.speed < 0) {
          throw new RangeError(`speed must be 0 or more, got ${command.speed}`);
        }
        this.speed = command.speed;
        return;
    }
  }
}
