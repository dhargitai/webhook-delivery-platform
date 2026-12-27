/** The names beside the stations and buildings. Lengths are in CSS pixels. */
export const LABELS = {
  /** On a canvas narrower than this, the names are small and leave out the tenant. */
  narrowBelow: 700,
  /** The same for one that is lower, as on a phone held sideways: the names are above each other. */
  lowBelow: 400,
  size: 14,
  narrowSize: 11,
  /** How far receivers' names move left there, or the last would leave the canvas. */
  narrowShift: 8,
  /** Between the object and its name. */
  gap: 5,
} as const;
