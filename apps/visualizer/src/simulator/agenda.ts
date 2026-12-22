export interface AgendaEntry<T> {
  /** When it is due, in ms on the simulator's clock. */
  at: number;
  item: T;
}

interface Queued<T> extends AgendaEntry<T> {
  /** The order it was added in, which settles ties. */
  order: number;
}

/**
 * The simulator's to-do list: gives back what is due earliest. Items due at the
 * same time come out in the order they went in; without that rule one seed
 * could tell two stories.
 *
 * It is a binary heap, an array read as a tree: the children of index i are at
 * 2i + 1 and 2i + 2, and no child is due before its parent. The earliest is
 * therefore always at index 0, and adding or taking one item moves only the
 * items on a single path through the tree, about 13 of 10,000.
 */
export class Agenda<T> {
  private readonly heap: Queued<T>[] = [];
  private added = 0;

  add(at: number, item: T): void {
    const entry = { at, item, order: this.added++ };
    // Climb from the first free place, moving later parents down.
    let index = this.heap.length;
    while (index > 0) {
      const parentIndex = (index - 1) >> 1;
      const parent = this.heap[parentIndex];
      if (parent === undefined || !isBefore(entry, parent)) break;
      this.heap[index] = parent;
      index = parentIndex;
    }
    this.heap[index] = entry;
  }

  /** Takes out the earliest item, if it is due at `until` or before. */
  takeDue(until: number): AgendaEntry<T> | undefined {
    const first = this.heap[0];
    if (first === undefined || first.at > until) return undefined;
    const last = this.heap.pop();
    if (last !== undefined && last !== first) this.sinkFromTop(last);
    return { at: first.at, item: first.item };
  }

  /** Puts `entry` at the top, then moves earlier children up past it. */
  private sinkFromTop(entry: Queued<T>): void {
    let index = 0;
    for (;;) {
      const leftIndex = 2 * index + 1;
      const left = this.heap[leftIndex];
      if (left === undefined) break;
      const right = this.heap[leftIndex + 1];
      const rightIsEarlier = right !== undefined && isBefore(right, left);
      const child = rightIsEarlier ? right : left;
      if (!isBefore(child, entry)) break;
      this.heap[index] = child;
      index = rightIsEarlier ? leftIndex + 1 : leftIndex;
    }
    this.heap[index] = entry;
  }
}

function isBefore(a: Queued<unknown>, b: Queued<unknown>): boolean {
  return a.at < b.at || (a.at === b.at && a.order < b.order);
}
