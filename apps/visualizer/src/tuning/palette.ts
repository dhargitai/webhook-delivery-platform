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
  /** Its wheel, and the tube of a station. */
  metal: '#b5a78a',
  bin: '#5c5a5e',
  hatch: '#11141b',
  /** What rolls down in front of it. */
  shutter: '#8d97a8',
  /** The glass of the tubes and the loop: pale and cool, so that it tints what is inside only a little. */
  tube: '#b9d3e6',
  /**
   * A lamp that is off, as it is while the circuit is closed. Dark, because
   * what it reflects is added to its glow, and would make red look pink.
   */
  lamp: '#2f343f',

  /** A window without light: what is left when `windowLight` goes out. */
  windowGlass: '#1a1f2a',
  windowLight: '#ffb45e',

  /** What the soft light sends down from above, and up from the floor. */
  sky: '#b9c3da',
  ground: '#3a3346',
  moon: '#eceffa',

  /** Around a button of the page, light enough to see where it ends. */
  controlEdge: '#66718a',

  label: '#d3d9e6',
  /** For the less important part of a label. */
  labelMuted: '#8f98ab',

  /** The first of the vivid ones: a capsule on its first attempt. */
  capsule: '#8fe9ff',
  /** One that a building refused, on its way back. */
  capsuleRefused: '#ff4a2b',
  /** One that waits for another try, or is on its way to it. */
  capsuleWaiting: '#ffbf3f',
  /** One that was not sent, because the circuit is open. */
  capsuleParked: '#a78bfa',
  /** The one that tests whether a building works again. */
  capsuleTest: '#ffffff',
  capsuleAccepted: '#6ee787',
  capsuleDead: '#7d828c',
  /** The barrier before a building. Lit in the red of the lamp when it is shut. */
  barrier: '#c9554a',
  /** What the lamps say about a circuit. */
  circuitOpen: '#ff1205',
  circuitHalfOpen: '#ff8c00',
} as const;
