/** Where the camera stands, seen from the point it looks at. */
export interface CameraAngles {
  /** Around the vertical axis, in degrees: 0 is on the z axis, 90 on the x. */
  azimuth: number;
  /** Above the floor, in degrees: 0 is at floor level, 90 straight above. */
  elevation: number;
  /** From that point, in world units. Does not change any size on screen. */
  distance: number;
}

export const CAMERA = {
  azimuth: 45,
  /** True isometric: from here all three axes look equally long. */
  elevation: (Math.atan(Math.SQRT1_2) * 180) / Math.PI,
  distance: 30,
  /** 1 shows the whole scene, as large as it fits; 2 is twice as close. */
  zoom: 1,
  /** The share of the canvas to keep free on each side of the scene. */
  margin: 0.05,
  /** How many times closer than the whole scene a visitor can go. */
  maxZoom: 6,
  /** How many times closer one press of the + button goes. */
  zoomStep: 1.5,
} as const satisfies CameraAngles & Record<string, number>;
