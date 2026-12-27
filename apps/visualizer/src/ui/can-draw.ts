/** Whether this browser can draw the scene. Three.js needs WebGL 2. */
export function canDraw(): boolean {
  const gl = document.createElement('canvas').getContext('webgl2');
  if (gl === null) return false;
  // Browsers allow only a few of these at a time, and the scene needs one.
  gl.getExtension('WEBGL_lose_context')?.loseContext();
  return true;
}
