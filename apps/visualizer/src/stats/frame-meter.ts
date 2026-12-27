export interface FrameStats {
  /** Frames per second. The browser never goes above the screen's own rate. */
  fps: number;
  /** The longest time from one frame to the next, in ms: a stutter shows here. */
  slowestMs: number;
  /**
   * How long the main thread is busy per frame, on average, in ms. The GPU
   * works on its own, so a low number at a low `fps` means that the GPU is the
   * slow one. A high one may include waiting until the GPU takes more work.
   */
  workMs: number;
  /** How often the last frame told the GPU to draw something. */
  drawCalls: number;
}

/**
 * Measures the frames of the last `windowMs`. It reads no clock: the caller
 * passes the moments in, in ms.
 */
export class FrameMeter {
  /** Oldest first. */
  private frames: { start: number; workMs: number }[] = [];
  private started = 0;
  private drawCalls = 0;

  constructor(private readonly windowMs: number) {}

  /** Before anything is moved or drawn. */
  begin(now: number): void {
    this.started = now;
  }

  /** Once the frame is handed to the GPU. */
  end(now: number, drawCalls: number): void {
    this.frames.push({ start: this.started, workMs: now - this.started });
    this.drawCalls = drawCalls;
    const oldest = this.started - this.windowMs;
    while ((this.frames[0]?.start ?? Infinity) < oldest) this.frames.shift();
  }

  /** Null until there are two frames, since a rate needs a time between. */
  read(): FrameStats | null {
    const first = this.frames[0];
    const last = this.frames.at(-1);
    if (first === undefined || last === undefined || first === last) {
      return null;
    }
    let slowestMs = 0;
    let work = 0;
    let previous = first.start;
    for (const { start, workMs } of this.frames) {
      slowestMs = Math.max(slowestMs, start - previous);
      work += workMs;
      previous = start;
    }
    return {
      fps: ((this.frames.length - 1) * 1_000) / (last.start - first.start),
      slowestMs,
      workMs: work / this.frames.length,
      drawCalls: this.drawCalls,
    };
  }
}
