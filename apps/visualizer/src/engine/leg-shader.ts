import { RING_SPOTS } from './ring-spot.js';

/**
 * What a capsule does at the ends of a leg. Without one it goes at the same
 * speed all the way.
 *
 * - `start`: it is pulled away from rest, and grows.
 * - `end`: it slows down to rest, and shrinks to nothing on the way.
 * - `stop`: it slows down to rest, and stays there at its full size.
 * - `vanish`: it shrinks to nothing, all the way.
 * - `kick`: it is thrown back from where it rested, faster than it cruises.
 * - `shift`: from rest to rest, a short way.
 * - `join`: at the same speed, and to its spot across the ring at the end.
 * - `round`: at the same speed, at its spot.
 * - `part`: at the same speed, and from its spot to the middle at the start.
 * - `turn`: pulled back from where it stopped, and over into the other lane.
 */
export type Rest =
  | 'start'
  | 'end'
  | 'stop'
  | 'vanish'
  | 'kick'
  | 'shift'
  | 'join'
  | 'round'
  | 'part'
  | 'turn'
  | undefined;

/** The place in this list is the number that the shader knows it by. */
const RESTS: readonly Rest[] = [
  undefined,
  'start',
  'end',
  'stop',
  'vanish',
  'kick',
  'shift',
  'join',
  'round',
  'part',
  'turn',
];

/** How many numbers the shader gets per capsule for its leg. */
export const LEG_STRIDE = 4;

/**
 * What kind of leg it is as a single number, because an attribute holds four,
 * and the start, the duration and the row take three. Each choice counts in
 * steps as large as all the choices before it together, as digits do:
 * 11 kinds of rest, times 2 numbers of lanes. `unpackLeg` in the
 * shader takes it apart again.
 */
export function legCode({
  rest,
  lanes,
}: {
  rest?: Rest;
  lanes: 1 | 2;
}): number {
  return RESTS.indexOf(rest) + (lanes === 2 ? 11 : 0);
}

/**
 * `poseOnLeg` (leg.ts) in GLSL, the language of the GPU. The two must give the
 * same pose: change one, and change the other.
 *
 * Two things differ. The curve is looked up in the texture of curve-samples.ts.
 * And a function cannot be passed in, so instead of an easing a leg says where
 * it rests, from which everything about its two ends follows.
 */
export const POSE_ON_LEG = /* glsl */ `
  // A row per curve, a pixel per sample.
  uniform sampler2D uCurves;
  // The same for the direction of the curve at each sample.
  uniform sampler2D uDirections;
  // The share of a trip's time spent speeding up or slowing down.
  uniform float uSuction;
  // How many times its cruising speed a refused capsule leaves the hatch at.
  uniform float uKick;
  // How long a capsule takes to grow where it starts, or to shrink where it
  // ends, in seconds.
  uniform float uAppear;
  // How far to the right a capsule keeps where there are two lanes.
  uniform float uLane;
  // How far from the middle of the ring the spots are, and over which share of
  // a tube a capsule moves there.
  uniform float uSpot;
  uniform float uMerge;
  // Over which share of its way back a turned capsule changes lanes.
  uniform float uTurn;

  struct Leg {
    float row;
    // The part of the curve it covers, as shares of its length. More than 1 is
    // more than once round a ring.
    float from;
    float to;
    // How far to the right of the middle, in world units.
    float lane;
    // In seconds.
    float duration;
    // 0 to 10, in the order of RESTS.
    float rest;
  };

  struct Pose {
    vec3 position;
    vec3 direction;
    float scale;
  };

  // From start, duration, row and code, and the part of the curve. See legCode.
  Leg unpackLeg(vec4 numbers, vec2 span) {
    int code = int(numbers.w);
    return Leg(
      numbers.z,
      span.x,
      span.y,
      code / 11 == 1 ? uLane : 0.0,
      numbers.y,
      float(code % 11)
    );
  }

  // launched in easing.ts. With a kick of 0 it is the suction.
  float launched(float share, float kick) {
    // At full speed at once. The first formula below would divide by 0, and
    // rounding can make a share a hair less than 0, which is where it is used.
    if (uSuction == 0.0) return share;
    float lead = (kick - 1.0) / 2.0 * uSuction;
    float distance = share < uSuction
      ? kick * share - (kick - 1.0) * share * share / (2.0 * uSuction)
      : share + lead;
    return distance / (1.0 + lead);
  }

  float ease(float share, float rest) {
    if (rest == 1.0 || rest == 10.0) return launched(share, 0.0);
    if (rest == 2.0 || rest == 3.0) return 1.0 - launched(1.0 - share, 0.0);
    if (rest == 5.0) return launched(share, uKick);
    // From rest to rest: GLSL has the same formula as easing.ts built in.
    if (rest == 6.0) return smoothstep(0.0, 1.0, share);
    return share;
  }

  // ringSpot in ring-spot.ts: to the right, and above.
  vec2 ringSpot(float seed) {
    float spot = floor(seed * float(${RING_SPOTS}));
    float angle = spot * 1.0471976;
    return spot == 0.0 ? vec2(0.0) : vec2(cos(angle), sin(angle)) * uSpot;
  }

  // How far it is from the middle to its spot, from 0 to 1.
  float merged(float rest, float travelled) {
    if (rest == 8.0) return 1.0;
    float toRing = rest == 7.0 ? 1.0 - travelled : travelled;
    return smoothstep(0.0, 1.0, 1.0 - toRing / uMerge);
  }

  Pose poseOnLeg(Leg leg, float seconds, float seed) {
    float time = clamp(seconds, 0.0, leg.duration);
    float travelled = clamp(ease(time / leg.duration, leg.rest), 0.0, 1.0);
    float along = mix(leg.from, leg.to, travelled);
    // The end of a tube is 1, and has to stay that.
    if (along > 1.0) along = fract(along);
    float way = leg.to < leg.from ? -1.0 : 1.0;

    // The two samples it is between, and how far from the first to the second.
    int samples = textureSize(uCurves, 0).x;
    float place = along * float(samples - 1);
    int column = min(int(place), samples - 2);
    ivec2 before = ivec2(column, int(leg.row));
    ivec2 after = before + ivec2(1, 0);
    float share = place - float(column);

    Pose pose;
    pose.position = mix(
      texelFetch(uCurves, before, 0).xyz,
      texelFetch(uCurves, after, 0).xyz,
      share
    );
    // Looked up rather than taken from the two places: that would be the same
    // all the way between two samples, and a capsule would turn in jerks.
    pose.direction = way * normalize(mix(
      texelFetch(uDirections, before, 0).xyz,
      texelFetch(uDirections, after, 0).xyz,
      share
    ));
    if (leg.lane != 0.0) {
      vec3 right = normalize(cross(pose.direction, vec3(0.0, 1.0, 0.0)));
      float side = leg.rest == 10.0
        ? 2.0 * smoothstep(0.0, uTurn, travelled) - 1.0
        : 1.0;
      pose.position += right * leg.lane * side;
    }
    // It is pulled back as it is, and keeps facing the way it came.
    if (leg.rest == 10.0) pose.direction = -pose.direction;
    if (leg.rest >= 7.0 && leg.rest <= 9.0) {
      vec2 spot = ringSpot(seed) * merged(leg.rest, travelled);
      vec3 right = normalize(cross(pose.direction, vec3(0.0, 1.0, 0.0)));
      pose.position += right * spot.x + cross(right, pose.direction) * spot.y;
    }

    pose.scale = 1.0;
    if (leg.rest == 1.0) pose.scale = clamp(time / uAppear, 0.0, 1.0);
    if (leg.rest == 2.0) {
      pose.scale = clamp((leg.duration - time) / uAppear, 0.0, 1.0);
    }
    if (leg.rest == 4.0) pose.scale = 1.0 - time / leg.duration;
    return pose;
  }

  // Turns a point or a normal of a shape that stands upright, so that its top
  // points in the direction, which is 1 long. It takes the shortest turn there,
  // like setFromUnitVectors in Three.js.
  vec3 turned(vec3 v, vec3 direction) {
    // A quaternion: the axis to turn around, and the angle, both in a form that
    // needs no sine or cosine. The axis is at a right angle to "up" and to the
    // direction, which is what a cross product gives.
    vec4 turn = vec4(direction.z, 0.0, -direction.x, 1.0 + direction.y);
    // Straight down, every axis is as good as another, and all four are 0. So
    // one is chosen: half a turn around z. A capsule lands in the bin this way.
    turn = dot(turn, turn) < 1e-12 ? vec4(0.0, 0.0, 1.0, 0.0) : normalize(turn);
    return v + 2.0 * cross(turn.xyz, cross(turn.xyz, v) + turn.w * v);
  }
`;
