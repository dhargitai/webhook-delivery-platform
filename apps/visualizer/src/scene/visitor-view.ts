/** On the canvas in pixels, or in the scene in world units. y points up. */
export interface Point {
  x: number;
  y: number;
}

/** The view that shows the whole scene, which a visitor starts from. */
export interface Fit {
  /** Pixels per world unit. */
  zoom: number;
  /** From the middle of the scene to its edges, in world units. */
  reach: Point;
}

const MIDDLE: Point = { x: 0, y: 0 };

/**
 * What a visitor did to the view: how much closer they went, and how far they
 * moved. It is kept apart from the fitted view, so a canvas that changes its
 * size gets a new fit without losing the visitor's place.
 *
 * Without React, because a gesture changes it on every frame. The camera reads
 * it before each one.
 */
export class VisitorView {
  /** Times the fitted view: 1 shows the whole scene. */
  private closer = 1;
  /** From the middle of the scene, along the screen, in world units. */
  private moved = MIDDLE;
  private fit: Fit = { zoom: 1, reach: MIDDLE };
  private readonly listeners = new Set<() => void>();

  constructor(private readonly maxZoom: number) {}

  get zoom(): number {
    return this.closer;
  }

  get offset(): Point {
    return this.moved;
  }

  readonly isZoomedIn = (): boolean => this.closer > 1;

  /** Called at first, and whenever the canvas or the camera changes. */
  fitTo(fit: Fit): void {
    this.fit = fit;
    this.moveTo(this.moved);
  }

  /**
   * `pointer` is where on the canvas, from its middle, in pixels. What is there
   * stays there. A pixel covers `1 / zoom` world units, so at `pointer` the
   * scene would slide by the difference between before and after: the view
   * moves by just that much.
   */
  zoomTo(zoom: number, pointer: Point = MIDDLE): void {
    const before = this.fit.zoom * this.closer;
    this.closer = Math.min(this.maxZoom, Math.max(1, zoom));
    const after = this.fit.zoom * this.closer;
    const slide = 1 / before - 1 / after;
    this.moveTo({
      x: this.moved.x + pointer.x * slide,
      y: this.moved.y + pointer.y * slide,
    });
    this.notify();
  }

  /** Drags the scene by so many pixels. The view goes the other way. */
  moveBy(pixels: Point): void {
    const pixelsPerUnit = this.fit.zoom * this.closer;
    this.moveTo({
      x: this.moved.x - pixels.x / pixelsPerUnit,
      y: this.moved.y - pixels.y / pixelsPerUnit,
    });
    this.notify();
  }

  reset(): void {
    this.zoomTo(1);
  }

  /** Returns how to stop listening. */
  readonly subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  };

  /**
   * Keeps the edges of the view within the scene. Zoomed in 4 times, the view
   * is a quarter as wide, so its middle can go three quarters of the way to an
   * edge. At 1 it cannot go anywhere, which is what brings it back.
   */
  private moveTo({ x, y }: Point): void {
    const { reach } = this.fit;
    const share = 1 - 1 / this.closer;
    this.moved = {
      x: clamp(x, reach.x * share),
      y: clamp(y, reach.y * share),
    };
  }

  private notify(): void {
    for (const listener of this.listeners) listener();
  }
}

function clamp(value: number, limit: number): number {
  return Math.min(limit, Math.max(-limit, value));
}
