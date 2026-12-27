import { useThree } from '@react-three/fiber';
import { type RefObject, useContext, useLayoutEffect, useMemo } from 'react';
import { Mesh, type Object3D, OrthographicCamera, Vector3 } from 'three';
import { CAPSULES } from '../tuning/capsules.js';
import { SELECTION } from '../tuning/selection.js';
import { capsulePoser } from './capsule-pose.js';
import { pickCapsule } from './pick-capsule.js';
import { PlaybackContext } from './playback.js';
import type { Click } from './scene-clicks.js';
import type { StoryCapsules } from './story-capsules.js';

/** The key of the capsule at a click, or null. */
export type PickAt = (click: Click) => string | null;

/** What a capsule can be hidden by: everything but glass. */
function solidsOf(scene: Object3D): Object3D[] {
  const solids: Object3D[] = [];
  scene.traverseVisible((object) => {
    if (!(object instanceof Mesh)) return;
    const materials = [object.material].flat();
    if (materials.every(({ transparent }) => !transparent)) solids.push(object);
  });
  return solids;
}

/**
 * Lets `pickAt` answer for as long as the scene is there. The page around the
 * canvas asks it with a click, and only in here are the camera and the numbers
 * that the capsules are drawn with.
 */
export function useCapsulePicker(
  pickAt: RefObject<PickAt>,
  story: StoryCapsules,
  { size, ...way }: { size: number } & Parameters<typeof capsulePoser>[0],
): void {
  const get = useThree((state) => state.get);
  const clock = useContext(PlaybackContext);
  const { handle, pull, kick, lane, spot, merge } = way;
  const poser = useMemo(
    () => capsulePoser({ handle, pull, kick, lane, spot, merge }),
    [handle, pull, kick, lane, spot, merge],
  );
  useLayoutEffect(() => {
    pickAt.current = ({ x, y, isTouch }) => {
      const { camera, gl, scene, size: canvas } = get();
      if (!(camera instanceof OrthographicCamera)) return null;
      const { left, top } = gl.domElement.getBoundingClientRect();
      const capsules = Array.from(story.drawnLegs(), ({ key, slot, leg }) => {
        const pose = {
          position: new Vector3(),
          direction: new Vector3(),
          scale: 0,
        };
        poser(leg, slot, clock.seconds, pose);
        return { key, pose };
      });
      return pickCapsule({
        capsules,
        pointer: { x: x - left, y: y - top },
        reach: isTouch ? SELECTION.reach.touch : SELECTION.reach.mouse,
        size,
        length: size * CAPSULES.length,
        camera,
        canvas,
        solids: solidsOf(scene),
      });
    };
    return () => {
      pickAt.current = () => null;
    };
  }, [pickAt, story, poser, clock, get, size]);
}
