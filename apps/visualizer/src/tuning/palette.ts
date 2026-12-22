/**
 * The colours of the post office at night. The surroundings are dark and
 * muted, because the bright colours are kept for the data: only what a
 * delivery or a circuit does may be vivid.
 *
 * These are the colours of the surfaces. What reaches the screen is darker or
 * lighter, depending on the light that falls on them.
 */
export const PALETTE = {
  /** Behind the scene: the page itself, so no light changes it. */
  night: '#0d1017',
  floor: '#2a2d36',

  /** Where deliveries come from: warm, like the wood of a counter. */
  station: '#94705a',
  /** Where they go: cool, like slate. */
  building: '#7a869c',
  roof: '#4d566a',
  /** The machine in the middle: the lightest of the surroundings. */
  sorter: '#a8987a',
  /** Its wheel, the loop and the tubes' ends. */
  metal: '#b5a78a',
  bin: '#5c5a5e',
  hatch: '#262c39',
  /** Until the lamps show the state of the circuit. */
  lamp: '#a2a8b4',

  /** A window without light: what is left when `windowLight` goes out. */
  windowGlass: '#1a1f2a',
  windowLight: '#ffb45e',

  /** What the soft light sends down from above, and up from the floor. */
  sky: '#b9c3da',
  ground: '#3a3346',
  moon: '#eceffa',
} as const;
