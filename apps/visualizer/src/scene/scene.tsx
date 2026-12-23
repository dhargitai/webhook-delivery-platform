import { Html, Line, OrthographicCamera } from '@react-three/drei';
import { Canvas, useFrame, useThree } from '@react-three/fiber';
import { Leva, useControls } from 'leva';
import {
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
} from 'react';
import { type Mesh, type OrthographicCamera as Camera, Vector3 } from 'three';
import { CAMERA } from '../tuning/camera.js';
import { CAPSULES } from '../tuning/capsules.js';
import {
  cruiseDuration,
  type Easing,
  even,
  reversed,
  suction,
} from '../engine/easing.js';
import type { Leg, Pose } from '../engine/leg.js';
import { WORLD } from '../simulator/world.js';
import { LABELS } from '../tuning/labels.js';
import { LAYOUT, type LayoutItem } from '../tuning/layout.js';
import { MOON, SKY } from '../tuning/lights.js';
import { PALETTE } from '../tuning/palette.js';
import { TUBES } from '../tuning/tubes.js';
import type { ShownCircuits } from '../playback/shown-circuits.js';
import { cameraAxes, cameraPosition } from './camera-position.js';
import { CircuitsContext } from './circuits-context.js';
import { fitView } from './fit-view.js';
import { Glass } from './glass.js';
import { labelsOf } from './labels.js';
import { poseOnRoute } from './route.js';
import { SHAPES } from './shapes.js';
import { socketsOf } from './sockets.js';
import { tubeCurve } from './tube-curve.js';
import { type Tube, tubesOf } from './tubes.js';
import { add, scale } from './vector.js';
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
function Lights() {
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
        intensity={sky}
      />
      <directionalLight
        color={PALETTE.moon}
        intensity={moon}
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
function Item({ id, role, position, size }: LayoutItem) {
  const Shape = SHAPES[role];
  return (
    <group position={position}>
      <Shape id={id} size={size} />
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

const TUBE_LIST = tubesOf(LAYOUT);

const HANDLE_CONTROL = {
  handle: { value: TUBES.handle, min: 0, max: 1.5, step: 0.05 },
};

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

interface Way {
  tube: Tube;
  backwards?: boolean;
  /** Where on this leg the capsule stands still. Elsewhere it is at speed. */
  rest?: 'start' | 'end';
}

function tubeOf(id: string): Tube {
  const tube = TUBE_LIST.find((candidate) => candidate.id === id);
  if (tube === undefined) throw new Error(`no tube ${id}`);
  return tube;
}

const KITCHEN = tubeOf('sorter:out:bakery-kitchen>bakery-kitchen:hatch');

// The ways of the two capsules, until the events decide.
/** Delivered: from a station to a building. */
const THERE: readonly Way[] = [
  { tube: tubeOf('bakery:out>sorter:in:bakery'), rest: 'start' },
  { tube: KITCHEN, rest: 'end' },
];
/** Refused: back through the same tube, and on to the loop. */
const BACK: readonly Way[] = [
  { tube: KITCHEN, backwards: true, rest: 'start' },
  { tube: tubeOf('sorter:out:loop>loop:in') },
];

/** How a capsule stands before it is turned: along the y axis. */
const STANDING = new Vector3(0, 1, 0);

/** Pulled away from where it rests, and slowing down towards it. */
function easingFor(rest: Way['rest'], amount: number): Easing {
  if (rest === undefined) return even;
  return rest === 'start' ? suction(amount) : reversed(suction(amount));
}

/** One capsule, going the same way over and over. */
function Capsule({ way, color }: { way: readonly Way[]; color: string }) {
  const {
    speed,
    suction: pull,
    size,
    lane,
    glow,
  } = useControls('Capsule', {
    // Not 0, at which a trip would never end.
    speed: { value: CAPSULES.speed, min: 0.5, max: 20, step: 0.5 },
    suction: { value: CAPSULES.suction, min: 0, max: 1, step: 0.05 },
    size: { value: CAPSULES.size, min: 0.05, max: 0.6, step: 0.01 },
    lane: { value: CAPSULES.lane, min: 0, max: 0.3, step: 0.005 },
    glow: { value: CAPSULES.glow, min: 0, max: 2, step: 0.05 },
  });
  // The tubes' own control, so that the capsule keeps to their path.
  const { handle } = useControls('Tubes', HANDLE_CONTROL);
  const legs = useMemo(
    () =>
      way.map(({ tube: { from, to, lanes }, backwards, rest }): Leg => {
        const curve = tubeCurve(from, to, handle);
        return {
          curve,
          backwards,
          lane: lanes === 2 ? lane : 0,
          duration: cruiseDuration(
            curve.getLength(),
            speed,
            rest === undefined ? 0 : pull,
          ),
          easing: easingFor(rest, pull),
          appear: rest === 'start' ? CAPSULES.appear : 0,
          disappear: rest === 'end' ? CAPSULES.appear : 0,
        };
      }),
    [way, handle, lane, speed, pull],
  );
  const ref = useRef<Mesh>(null);
  const [pose] = useState((): Pose => ({
    position: new Vector3(),
    direction: new Vector3(),
    scale: 1,
  }));

  // Where it is follows from the time alone, not from where it was a frame
  // ago: a slow device draws fewer positions, but the same journey. The mesh
  // is moved directly, so React has nothing to render.
  useFrame(({ clock }) => {
    const mesh = ref.current;
    if (mesh === null) return;
    poseOnRoute(legs, clock.elapsedTime, pose);
    mesh.position.copy(pose.position);
    mesh.scale.setScalar(pose.scale);
    // The shortest turn from standing to the direction of travel. It may also
    // roll the capsule around its length, which cannot be seen: it is round.
    mesh.quaternion.setFromUnitVectors(STANDING, pose.direction);
  });

  return (
    <mesh ref={ref}>
      {/* The radius, the length without the round ends, then the detail of an
          end and the number of sides. */}
      <capsuleGeometry args={[size / 2, size * (CAPSULES.length - 1), 8, 16]} />
      <meshStandardMaterial
        color={color}
        emissive={color}
        emissiveIntensity={glow}
      />
    </mesh>
  );
}

const LABEL_LIST = labelsOf(LAYOUT, WORLD);

/**
 * Who sends and who receives, as HTML over the canvas: sharp at any size, and
 * text that a screen reader can find. `Html` works out where its point is on
 * the screen before every frame, and moves the text there.
 */
function Labels() {
  const { labels, labelSize } = useControls('Labels', {
    labels: true,
    // Times the size in `tuning/labels.ts`.
    labelSize: { value: 1, min: 0.5, max: 2, step: 0.05 },
  });
  const narrow = useThree(({ size }) => size.width < LABELS.narrowBelow);
  if (!labels) return null;

  return LABEL_LIST.map(({ id, side, tenant, name, at }) => (
    <Html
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
    </Html>
  ));
}

/** Open, the tweak panel would cover a phone's canvas: there it starts folded. */
const PANEL_FOLDED = window.innerWidth < 600;

/** The post office, drawn from the layout, with lights that follow `circuits`. */
export function Scene({ circuits }: { circuits: ShownCircuits }) {
  const [visitor] = useState(() => new VisitorView(CAMERA.maxZoom));
  const zoomedIn = useSyncExternalStore(visitor.subscribe, visitor.isZoomedIn);
  const area = useRef<HTMLDivElement>(null);
  useVisitorGestures(area, visitor);

  return (
    <div
      style={{
        position: 'relative',
        height: '70vh',
        background: PALETTE.night,
      }}
    >
      <Leva collapsed={PANEL_FOLDED} />
      <div
        ref={area}
        style={{
          height: '100%',
          cursor: zoomedIn ? 'grab' : 'auto',
          // What the browser may still do with a finger that starts here: at
          // first scroll the page, and once zoomed in nothing.
          touchAction: zoomedIn ? 'none' : 'pan-x pan-y',
        }}
      >
        <Canvas>
          <SceneCamera visitor={visitor} />
          <Lights />
          <Helpers />
          <CircuitsContext value={circuits}>
            {LAYOUT.map((item) => (
              <Item key={item.id} {...item} />
            ))}
          </CircuitsContext>
          <Tubes />
          <Capsule way={THERE} color={PALETTE.capsule} />
          <Capsule way={BACK} color={PALETTE.capsuleRefused} />
          <Sockets />
          <Labels />
        </Canvas>
      </div>
      <ZoomButtons view={visitor} />
    </div>
  );
}
