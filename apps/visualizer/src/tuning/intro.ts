/** The introduction: one sender, two receivers, and what happens in between. */
export const INTRO = {
  /** Who sends, and the two who get it. */
  sender: 'bakery',
  receivers: ['bakery-kitchen', 'bakery-accounts'],
  /** The receiver that cannot take the second message. */
  troubled: 'bakery-accounts',
  /** An event that both subscribed to, and one that only `troubled` did. */
  forBoth: 'order.placed',
  forTroubled: 'order.paid',
  /**
   * How much faster than usual the capsule waits in the loop, while its stripes
   * add up. Usual is half as fast for visitors who want less motion.
   */
  fast: 4,
  /**
   * From the moment that a card is about until the scene stops for it, in ms of
   * the story: enough to see it happen.
   */
  pause: { arrived: 400, inLoop: 300, refused: 150, landed: 1_200 },
  /** How often it looks whether that moment has come, in ms. */
  everyMs: 30,
  /** What is left of the lights while a card points at something, 0 to 1. */
  dim: 0.35,
  /** The light that it points with, where 1 is its own colour once more. */
  glow: 0.6,
} as const;
