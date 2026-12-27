import { Line, OrthographicCamera } from '@react-three/drei';
import { Canvas, useFrame, useThree } from '@react-three/fiber';
import { Leva, useControls } from 'leva';
import {
  type RefObject,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
} from 'react';
import type { OrthographicCamera as Camera } from 'three';
import { CAMERA } from '../tuning/camera.js';
import { WORLD } from '../simulator/world.js';
import { IS_DEV } from '../tuning/dev.js';
import { INTRO } from '../tuning/intro.js';
import { LABELS } from '../tuning/labels.js';
import { LAYOUT, type LayoutItem } from '../tuning/layout.js';
import { MOON, SKY } from '../tuning/lights.js';
import { PALETTE } from '../tuning/palette.js';
import { TUBES } from '../tuning/tubes.js';
import type { PlaybackClock } from '../playback/playback-clock.js';
import type { Pile } from '../engine/pile.js';
import type { ShownCircuits } from '../playback/shown-circuits.js';
import { FrameMeter } from '../stats/frame-meter.js';
import { cameraAxes, cameraPosition } from './camera-position.js';
import { Barriers } from './barriers.js';
import { Capsules } from './capsules.js';
import { CircuitsContext } from './circuits-context.js';
import { CurveCheck } from './curve-check.js';
import { fitView } from './fit-view.js';
import { FrameReadout, FrameTimer } from './frame-stats.js';
import { Glass } from './glass.js';
import { hasSmallNames, labelsOf } from './labels.js';
import { PlaybackContext, PlaybackDriver } from './playback.js';
import { useSceneClicks } from './scene-clicks.js';
import { SceneText, TextLayerContext } from './scene-text.js';
import { Selectable } from './selectable.js';
import { SHAPES } from './shapes.js';
import { socketsOf } from './sockets.js';
import { tubeCurve } from './tube-curve.js';
import { DeadLetters } from './dead-letters.js';
import { type Hatches, HatchesContext } from './hatches.js';
import type { StoryCapsules } from './story-capsules.js';
import { HANDLE_CONTROL, TUBE_LIST } from './tube-list.js';
import type { Tube } from './tubes.js';
import { add, scale } from './vector.js';
import type { PickAt } from './use-capsule-picker.js';
import { useCurveTexture } from './use-curve-texture.js';
import { useVisitorGestures } from './visitor-gestures.js';
import { VisitorView } from './visitor-view.js';
import { ZoomButtons } from './zoom-buttons.js';

/**
 * Shows the whole scene from a fixed angle, whatever the size of the canvas,
 * and from there whatever part of it the visitor went to.
 */
function SceneCamera({ visitor }: { visitor: VisitorView }) {
  const { zoom, margin, ...angles } = useControls('Camera', {
    zoom: { value: CAMERA.zoom, min: 0.5, max: 4, step: 0.05 },
    margin: { value: CAMERA.margin, min: 0, max: 0.4, step: 0.01 },
    azimuth: { value: CAMERA.azimuth, min: 0, max: 360, step: 1 },
    // Short of 90: straight above, "up" on the screen has no direction.
    elevation: { value: CAMERA.elevation, min: 0, max: 89, step: 0.01 },
    distance: { value: CAMERA.distance, min: 1, max: 100, step: 1 },
  });
  // In CSS pixels. A resize changes it, which renders this component again.
  const canvas = useThree((state) => state.size);
  const { target, reach, ...fit } = fitView(LAYOUT, angles, canvas, margin);
  const fitted = fit.zoom * zoom;
  const { x, y } = reach;
  useLayoutEffect(() => {
    visitor.fitTo({ zoom: fitted, reach: { x, y } });
  }, [visitor, fitted, x, y]);

  const ref = useRef<Camera>(null);
  // The camera is moved here rather than by its props, since a gesture may
  // change the visitor's view on every frame.
  useFrame(() => {
    const camera = ref.current;
    if (camera === null) return;
    const { right, up } = cameraAxes(angles);
    const { offset } = visitor;
    // Along the screen, so the angle stays the same.
    const lookingAt = add(
      target,
      add(scale(right, offset.x), scale(up, offset.y)),
    );
    camera.position.set(...cameraPosition(angles, lookingAt));
    camera.lookAt(...lookingAt);
    camera.zoom = fitted * visitor.zoom;
    camera.updateProjectionMatrix();
  });

  return <OrthographicCamera ref={ref} makeDefault near={0.1} far={200} />;
}

/** One soft light from everywhere, and one that comes from a direction. */
function Lights({ dim }: { dim: number }) {
  const { sky, moon, moonAzimuth, moonElevation } = useControls('Lights', {
    sky: { value: SKY.intensity, min: 0, max: 6, step: 0.1 },
    moon: { value: MOON.intensity, min: 0, max: 8, step: 0.1 },
    moonAzimuth: { value: MOON.azimuth, min: 0, max: 360, step: 1 },
    moonElevation: { value: MOON.elevation, min: 0, max: 90, step: 1 },
  });
  return (
    <>
      <hemisphereLight
        color={PALETTE.sky}
        groundColor={PALETTE.ground}
        intensity={sky * dim}
      />
      <directionalLight
        color={PALETTE.moon}
        intensity={moon * dim}
        // It shines from here towards the origin, with parallel rays. So only
        // the direction counts, and any distance gives the same picture.
        position={cameraPosition({
          azimuth: moonAzimuth,
          elevation: moonElevation,
          distance: 10,
        })}
      />
    </>
  );
}

/** One object of the layout: the shape of its role, moved to its place. */
function Item({
  id,
  role,
  position,
  size,
  chosen,
  highlighted,
  canSelect,
  onSelect,
}: LayoutItem & {
  chosen: boolean;
  highlighted: boolean;
  canSelect: boolean;
  onSelect: (id: string) => void;
}) {
  const Shape = SHAPES[role];
  const light = highlighted ? INTRO.glow : 0;
  return (
    <group position={position}>
      {role === 'building' ? (
        <Selectable
          id={id}
          chosen={chosen}
          isEnabled={canSelect}
          onSelect={onSelect}
        >
          {(glow) => <Shape id={id} size={size} glow={Math.max(glow, light)} />}
        </Selectable>
      ) : (
        <Shape id={id} size={size} glow={light} />
      )}
    </group>
  );
}

/** The axes and a grid of 1 by 1 units, for reading positions off the floor. */
function Helpers() {
  const { helpers } = useControls('Layout', { helpers: true });
  return (
    // Just above the base: in the same plane the two would flicker.
    <group visible={helpers} position={[0, 0.02, 0]}>
      {/* x is red, y (up) is green, z is blue. */}
      <axesHelper args={[6]} />
      <gridHelper
        args={[14, 14, '#4a5068', '#4a5068']}
        position={[0, -0.01, 0]}
      />
    </group>
  );
}

const SOCKETS = socketsOf(LAYOUT);

/**
 * Where the tubes will connect: orange where capsules come out of an object,
 * crimson where they go in, with a line in the socket's direction.
 */
function Sockets() {
  const { sockets } = useControls('Layout', { sockets: true });
  return (
    <group visible={sockets}>
      {SOCKETS.map(({ id, flow, position: [x, y, z], direction }) => {
        const color = flow === 'out' ? '#ff8c00' : '#d0006f';
        const [dx, dy, dz] = direction;
        const length = 0.5;
        // Without the depth test they show through walls. Transparent objects
        // are drawn last, so nothing is painted over them afterwards.
        const onTop = { depthTest: false, transparent: true };
        // The renderer would soften the colour, as it does for lit surfaces.
        const exact = { color, toneMapped: false };
        return (
          <group key={id} position={[x, y, z]}>
            <mesh>
              <sphereGeometry args={[0.1, 16, 16]} />
              <meshBasicMaterial {...exact} {...onTop} />
            </mesh>
            <Line
              points={[
                [0, 0, 0],
                [dx * length, dy * length, dz * length],
              ]}
              lineWidth={2}
              {...exact}
              {...onTop}
            />
          </group>
        );
      })}
    </group>
  );
}

/** Every tube of the layout, sharing one set of controls. */
function Tubes() {
  const { oneLane, twoLanes, ...look } = useControls('Tubes', {
    ...HANDLE_CONTROL,
    oneLane: { value: TUBES.radius[1], min: 0.05, max: 0.6, step: 0.005 },
    twoLanes: { value: TUBES.radius[2], min: 0.05, max: 0.6, step: 0.005 },
    segments: { value: TUBES.segments, min: 1, max: 128, step: 1 },
    sides: { value: TUBES.sides, min: 3, max: 32, step: 1 },
    path: false,
  });
  return TUBE_LIST.map((tube) => (
    <GlassTube
      key={tube.id}
      tube={tube}
      radius={tube.lanes === 2 ? twoLanes : oneLane}
      {...look}
    />
  ));
}

interface GlassTubeProps {
  tube: Tube;
  handle: number;
  radius: number;
  segments: number;
  sides: number;
  /** Whether to draw the path as a line, for comparison. */
  path: boolean;
}

function GlassTube({
  tube: { from, to },
  handle,
  radius,
  segments,
  sides,
  path,
}: GlassTubeProps) {
  // A new curve makes a new geometry, so keep it while it stays the same.
  const curve = useMemo(() => tubeCurve(from, to, handle), [from, to, handle]);
  return (
    <>
      <mesh>
        {/* The path, the pieces along it, the radius, the sides around it. */}
        <tubeGeometry args={[curve, segments, radius, sides]} />
        <Glass />
      </mesh>
      {path && (
        <Line points={curve.getPoints(40)} color="#7fd4ff" lineWidth={3} />
      )}
    </>
  );
}

/** All that goes through the tubes, by way of one texture with their paths. */
function Traffic({
  story,
  pickAt,
}: {
  story: StoryCapsules;
  pickAt: RefObject<PickAt>;
}) {
  const curves = useCurveTexture();
  return (
    <>
      <Capsules story={story} curves={curves} pickAt={pickAt} />
      {IS_DEV && <CurveCheck curves={curves} />}
    </>
  );
}

const LABEL_LIST = labelsOf(LAYOUT, WORLD);

/**
 * Who sends and who receives, as HTML over the canvas: sharp at any size, and
 * text that a screen reader can find. `Html` works out where its point is on
 * the screen before every frame, and moves the text there.
 */
function Labels({
  highlighted,
}: {
  /** The ids that stand out, if any do. */
  highlighted: readonly string[] | undefined;
}) {
  const { labels, labelSize } = useControls('Labels', {
    labels: true,
    // Times the size in `tuning/labels.ts`.
    labelSize: { value: 1, min: 0.5, max: 2, step: 0.05 },
  });
  const narrow = useThree(({ size }) => hasSmallNames(size));
  if (!labels) return null;

  return LABEL_LIST.map(({ id, side, tenant, name, at }) => (
    <SceneText
      key={id}
      position={at}
      // Under the tweak panel. Drei would put them on top of everything.
      zIndexRange={[1, 0]}
      style={{
        // Senders' names grow to the left and down from their point, and
        // receivers' to the right and up: away from the middle of the scene.
        ...(side === 'sender'
          ? { right: 0, top: LABELS.gap }
          : {
              left: narrow ? -LABELS.narrowShift : 0,
              bottom: LABELS.gap,
            }),
        color: PALETTE.label,
        opacity: highlighted?.includes(id) === false ? INTRO.dim : 1,
        font: `500 ${(narrow ? LABELS.narrowSize : LABELS.size) * labelSize}px/1.2 system-ui, sans-serif`,
        whiteSpace: 'nowrap',
        // A click goes through to the scene.
        pointerEvents: 'none',
      }}
    >
      {tenant !== undefined && !narrow && (
        <span style={{ color: PALETTE.labelMuted }}>{tenant} </span>
      )}
      {name}
    </SceneText>
  ));
}

/** Tells when there is something to see, and when there is not any more. */
function Watch({
  onReady,
  onLost,
}: {
  onReady: () => void;
  onLost: () => void;
}) {
  const canvas = useThree(({ gl }) => gl.domElement);
  const frames = useRef(0);
  useFrame(() => {
    // This runs before a frame is drawn, so in the second the first is there.
    frames.current++;
    if (frames.current === 2) onReady();
  });
  useEffect(() => {
    // Phones do this when they run out of memory.
    canvas.addEventListener('webglcontextlost', onLost);
    return () => canvas.removeEventListener('webglcontextlost', onLost);
  }, [canvas, onLost]);
  return null;
}

/** The post office, drawn from the layout, with lights that follow `circuits`. */
export function Scene({
  circuits,
  playback,
  story,
  hatches,
  pile,
  selected,
  canSelect,
  isPaused,
  onSelect,
  onSelectCapsule,
  onElsewhere,
  highlighted,
  onReady,
  onLost,
}: {
  circuits: ShownCircuits;
  playback: PlaybackClock;
  story: StoryCapsules;
  hatches: Hatches;
  pile: Pile;
  /** The id of the building that was chosen, if any. */
  selected: string | null;
  /** Whether the scene listens for clicks at all. */
  canSelect: boolean;
  /** Only then can a capsule be hit. */
  isPaused: boolean;
  onSelect: (id: string) => void;
  /** With its `capsuleKey`. */
  onSelectCapsule: (key: string) => void;
  /** A click that chose nothing. */
  onElsewhere: () => void;
  /** The ids of what stands out, while the rest goes dark. Usually none. */
  highlighted: readonly string[];
  /** It has been drawn for the first time. */
  onReady: () => void;
  /** The browser took WebGL away. */
  onLost: () => void;
}) {
  const [visitor] = useState(() => new VisitorView(CAMERA.maxZoom));
  const [meter] = useState(() => new FrameMeter(1_000));
  const zoomedIn = useSyncExternalStore(visitor.subscribe, visitor.isZoomedIn);
  const area = useRef<HTMLDivElement>(null);
  useVisitorGestures(area, visitor);
  const pickAt = useRef<PickAt>(() => null);
  const clicks = useSceneClicks({
    isEnabled: canSelect,
    onFirst: (click) => {
      const key = isPaused ? pickAt.current(click) : null;
      if (key !== null) onSelectCapsule(key);
      return key !== null;
    },
    onElsewhere,
  });
  const isPointing = highlighted.length > 0;

  return (
    <div
      style={{
        position: 'relative',
        height: '100%',
        background: PALETTE.night,
      }}
    >
      {/* It has to be there: without one, Leva adds a panel of its own. Open,
          it would cover the details of an endpoint. */}
      <Leva collapsed hidden={!IS_DEV} />
      <div
        ref={area}
        {...clicks}
        style={{
          // The names are in here too, and end where the canvas does.
          position: 'relative',
          overflow: 'hidden',
          height: '100%',
          cursor: zoomedIn ? 'grab' : 'auto',
          // What the browser may still do with a finger that starts here: at
          // first scroll the page, and once zoomed in nothing.
          touchAction: zoomedIn ? 'none' : 'pan-x pan-y',
        }}
      >
        <Canvas>
          <Watch onReady={onReady} onLost={onLost} />
          <SceneCamera visitor={visitor} />
          <Lights dim={isPointing ? INTRO.dim : 1} />
          {IS_DEV && <Helpers />}
          <Tubes />
          <TextLayerContext value={area}>
            <Labels highlighted={isPointing ? highlighted : undefined} />
            <PlaybackContext value={playback}>
              <PlaybackDriver />
              <Traffic story={story} pickAt={pickAt} />
              <CircuitsContext value={circuits}>
                <Barriers story={story} />
                <DeadLetters pile={pile} />
                <HatchesContext value={hatches}>
                  {LAYOUT.map((item) => (
                    <Item
                      key={item.id}
                      {...item}
                      chosen={item.id === selected}
                      highlighted={highlighted.includes(item.id)}
                      canSelect={canSelect}
                      onSelect={onSelect}
                    />
                  ))}
                </HatchesContext>
              </CircuitsContext>
            </PlaybackContext>
            {IS_DEV && <Sockets />}
          </TextLayerContext>

          {IS_DEV && <FrameTimer meter={meter} />}
        </Canvas>
      </div>
      {IS_DEV && <FrameReadout meter={meter} story={story} />}
      <ZoomButtons view={visitor} />
    </div>
  );
}
