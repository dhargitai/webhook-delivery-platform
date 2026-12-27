/**
 * Who has which place in the lists that the GPU reads. Those lists have a fixed
 * length, so a place is used again when its capsule is gone, and nothing is
 * made or thrown away while capsules come and go.
 *
 * Handing out the places in turn, as a ring does, would not work: a capsule
 * that waits for a retry stays far longer than one that is delivered at once,
 * and would lose its place to a newer one.
 */
export class Slots {
  /** By `capsuleKey`. */
  private readonly slots = new Map<string, number>();
  /** Slots that were used before and are free. The last one goes first. */
  private free: number[] = [];
  /** Slots from here on were never used. */
  private fresh = 0;
  /** Live capsules that came when all slots were taken. */
  private readonly hidden = new Set<string>();

  constructor(private readonly capacity: number) {}

  /**
   * The slot of a capsule, a new one if it has none yet. Undefined when there
   * is none left. Such a capsule stays hidden for as long as it lives: drawn
   * later, it would appear out of nowhere, half way.
   */
  take(key: string): number | undefined {
    const taken = this.slots.get(key);
    if (taken !== undefined || this.hidden.has(key)) return taken;
    const slot = this.free.pop() ?? this.nextFresh();
    if (slot === undefined) this.hidden.add(key);
    else this.slots.set(key, slot);
    return slot;
  }

  slotOf(key: string): number | undefined {
    return this.slots.get(key);
  }

  /**
   * The capsule is gone. Returns the slot that this freed, for the caller to
   * empty. Undefined if it had none, or was gone already.
   */
  release(key: string): number | undefined {
    this.hidden.delete(key);
    const slot = this.slots.get(key);
    // Freed twice, a slot would be given to two capsules.
    if (slot === undefined) return undefined;
    this.slots.delete(key);
    this.free.push(slot);
    return slot;
  }

  /** Another story starts: every slot is free. */
  reset(): void {
    this.slots.clear();
    this.hidden.clear();
    this.free = [];
    this.fresh = 0;
  }

  /** How many capsules have a slot. */
  get drawn(): number {
    return this.slots.size;
  }

  /** How many there are, with the hidden ones. */
  get live(): number {
    return this.slots.size + this.hidden.size;
  }

  /** All slots in use are below this one, so the GPU can stop here. */
  get reach(): number {
    return this.fresh;
  }

  private nextFresh(): number | undefined {
    return this.fresh < this.capacity ? this.fresh++ : undefined;
  }
}
