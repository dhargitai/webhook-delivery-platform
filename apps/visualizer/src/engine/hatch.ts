/** As in `HATCH`, with times in seconds. */
export interface HatchSettings {
  ajar: number;
  slam: number;
  shut: number;
  gulp: number;
  stiffness: number;
  damping: number;
  rebound: number;
}

/** What happens at a hatch: a capsule is accepted, or refused. */
export type Hit = 'gulp' | 'slam';

/**
 * How finely the spring is worked out, in seconds. A spring is a rule for the
 * next small moment, not a formula for any time. With steps as long as a frame,
 * it would move differently on another screen, and a stiff one would blow up.
 */
const STEP = 1 / 480;

/**
 * How far open one hatch is: 0 is shut, 1 is wide open.
 *
 * Two things move it. A slam falls by a curve, from wherever the hatch is, and
 * lands exactly on time. A spring does everything else. It only knows where the
 * hatch is, how fast it goes and where it should be, so anything can happen at
 * any time without a jump. But nobody can say when a spring will arrive, which
 * is too soft for a hit.
 */
export class Hatch {
  private open = 0;
  /** In openness per second. */
  private speed = 0;
  /** When it was last worked out. Before that it had always been at rest. */
  private last = -Infinity;
  private hits: { hit: Hit; at: number }[] = [];
  /** The last thing that happened, and how far open it was then. */
  private current: { hit: Hit; at: number; from: number } | undefined;

  hit(hit: Hit, at: number): void {
    this.hits.push({ hit, at });
  }

  /** How far open it is at a time, in s. */
  at(now: number, settings: HatchSettings): number {
    if (now < this.last) {
      // Time only goes back when another story starts.
      this.hits = [];
      this.last = -Infinity;
    }
    for (;;) {
      const [next] = this.hits;
      if (next === undefined || next.at > now) break;
      this.hits.shift();
      this.moveTo(Math.max(next.at, this.last), settings);
      this.current = { hit: next.hit, at: this.last, from: this.open };
    }
    this.moveTo(now, settings);
    return this.open;
  }

  private moveTo(now: number, settings: HatchSettings): void {
    // Long after the last hit it is at rest, and there is nothing to work out.
    if (now - this.last > 3) this.rest(now, settings);
    while (this.last < now) {
      const step = Math.min(STEP, now - this.last);
      this.last += step;
      this.takeStep(step, settings);
      // Too small to count, but it would keep the loop going.
      if (now - this.last < 1e-9) break;
    }
    this.last = now;
  }

  private rest(now: number, { ajar }: HatchSettings): void {
    this.open = ajar;
    this.speed = 0;
    this.last = now;
    this.current = undefined;
  }

  private takeStep(step: number, settings: HatchSettings): void {
    const { ajar, slam, shut, gulp, stiffness, damping, rebound } = settings;
    const { hit, at, from } = this.current ?? { at: -Infinity, from: ajar };
    const since = this.last - at;
    let { open } = this;

    if (hit === 'slam' && since < slam) {
      // It falls: the distance grows with the square of the time.
      this.speed = (-2 * from * since) / slam ** 2;
      this.open = from * (1 - (since / slam) ** 2);
      return;
    }

    let target = ajar;
    if (hit === 'slam' && since < slam + shut) target = 0;
    if (hit === 'gulp' && since < gulp) target = 1;
    // Pulled towards the target, and held back the more the faster it goes.
    // The new speed is used at once, which keeps the energy from growing.
    this.speed += (stiffness * (target - open) - damping * this.speed) * step;
    open += this.speed * step;
    if (open < 0) {
      // It hits the sill, and comes back slower.
      open = 0;
      this.speed *= -rebound;
    }
    if (open > 1) {
      open = 1;
      this.speed = 0;
    }
    this.open = open;
  }
}
