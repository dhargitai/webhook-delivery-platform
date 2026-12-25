import type { CapsuleEvent } from './capsule-moves.js';
import type { Status } from './capsule-source.js';

/** What a capsule shows of its delivery. */
export interface Look {
  /** Its colour. */
  status: Status;
  /** How many attempts it has used up, from 0: how tired it looks. */
  failures: number;
}

/** What an event makes of a capsule, for the moves that it leads to. */
export function statusAfter(event: CapsuleEvent): Status {
  switch (event.type) {
    case 'delivery.created':
    case 'delivery.replayed':
      return 'capsule';
    case 'attempt.started':
      // On its way for another try it keeps the colour that it waited in.
      return event.attempt === 1 ? 'capsule' : 'capsuleWaiting';
    case 'attempt.succeeded':
      return 'capsuleAccepted';
    case 'attempt.failed':
      // Without a call, no building has refused it.
      return event.reason === 'circuit_open'
        ? 'capsuleParked'
        : 'capsuleRefused';
    case 'retry.scheduled':
      return 'capsuleWaiting';
    case 'delivery.parked':
      return 'capsuleParked';
    case 'delivery.dead_lettered':
      return 'capsuleDead';
  }
}
