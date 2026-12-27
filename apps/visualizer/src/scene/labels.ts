import type { World } from '../simulator/world.js';
import { LABELS } from '../tuning/labels.js';
import type { LayoutItem } from '../tuning/layout.js';
import { add, type Vector } from './vector.js';

export interface Label {
  /** Of the object it names. */
  id: string;
  side: 'sender' | 'receiver';
  /** Whose endpoint it is. */
  tenant?: string;
  /** Of an endpoint without its tenant, so that it is short enough for a phone. */
  name: string;
  /** The point in the scene that the text starts from. */
  at: Vector;
}

/**
 * A label for everyone who sends or receives. A sender's hangs from the front
 * of its station and a receiver's stands on its building, so both rows of text
 * end up outside the rows of objects, clear of the tubes between them.
 */
export function labelsOf(layout: readonly LayoutItem[], world: World): Label[] {
  const items = new Map(layout.map((item) => [item.id, item]));
  return world.tenants.flatMap(({ id: tenantId, endpoints }) => {
    const tenant = readable(tenantId);
    const station = items.get(tenantId);
    const labels: Label[] = station
      ? [
          {
            id: tenantId,
            side: 'sender',
            name: tenant,
            at: add(station.position, [0, 0, station.size[2] / 2]),
          },
        ]
      : [];
    for (const { id } of endpoints) {
      const building = items.get(id);
      if (building === undefined) continue;
      labels.push({
        id,
        side: 'receiver',
        tenant,
        // An endpoint's id starts with its tenant's.
        name: readable(id.replace(`${tenantId}-`, '')),
        at: add(building.position, [0, building.size[1], 0]),
      });
    }
    return labels;
  });
}

/** Whether the names have to be small and short on a canvas of this size. */
export function hasSmallNames({
  width,
  height,
}: {
  width: number;
  height: number;
}): boolean {
  return width < LABELS.narrowBelow || height < LABELS.lowBelow;
}

/** `back-office` as "Back office". */
function readable(id: string): string {
  const words = id.replaceAll('-', ' ');
  return words.charAt(0).toUpperCase() + words.slice(1);
}
