/** Where the camera stands, seen from the origin it looks at. */
export interface CameraAngles {
  /** Around the vertical axis, in degrees: 0 is on the z axis, 90 on the x. */
  azimuth: number;
  /** Above the floor, in degrees: 0 is at floor level, 90 straight above. */
  elevation: number;
  /** From the origin, in world units. Does not change any size on screen. */
  distance: number;
}

export const CAMERA = {
  azimuth: 45,
  /** True isometric: from here all three axes look equally long. */
  elevation: (Math.atan(Math.SQRT1_2) * 180) / Math.PI,
  distance: 30,
  /** Screen pixels per world unit. */
  zoom: 42,
} as const satisfies CameraAngles & { zoom: number };
