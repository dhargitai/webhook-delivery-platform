import type { LayoutItem } from '../tuning/layout.js';
import { type Socket, socketsOf } from './sockets.js';

export interface Tube {
  /** Its two sockets: `bakery:out>sorter:in:bakery`. */
  id: string;
  from: Socket;
  to: Socket;
  /**
   * 2 when capsules also come back through it, as the ones that a building
   * refuses do.
   */
  lanes: 1 | 2;
}

/**
 * Every tube of the layout, found by pairing the sockets of its objects. Add a
 * station or a building, and it gets its tube.
 */
export function tubesOf(layout: readonly LayoutItem[]): Tube[] {
  const sockets = new Map(socketsOf(layout).map((s) => [s.id, s]));
  const socket = (id: string): Socket => {
    const found = sockets.get(id);
    if (found === undefined) throw new Error(`no socket ${id}`);
    return found;
  };
  const tube = (from: string, to: string, lanes: Tube['lanes']): Tube => ({
    id: `${from}>${to}`,
    from: socket(from),
    to: socket(to),
    lanes,
  });

  const sorter = layout.find(({ role }) => role === 'sorter')?.id;
  if (sorter === undefined) throw new Error('the layout has no sorter');

  return layout.flatMap(({ id, role }): Tube[] => {
    switch (role) {
      case 'station':
        return [tube(`${id}:out`, `${sorter}:in:${id}`, 1)];
      case 'building':
        return [tube(`${sorter}:out:${id}`, `${id}:hatch`, 2)];
      case 'loop':
        return [
          tube(`${sorter}:out:loop`, `${id}:in`, 1),
          tube(`${id}:out`, `${sorter}:in:loop`, 1),
        ];
      case 'bin':
        return [tube(`${sorter}:out:bin`, `${id}:in`, 1)];
      case 'base':
      case 'sorter':
        return [];
    }
  });
}
