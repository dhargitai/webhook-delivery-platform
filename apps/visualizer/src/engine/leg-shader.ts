/** Where a capsule stands still on a leg. Elsewhere it is at speed. */
export type Rest = 'start' | 'end' | undefined;

/** `Rest` as the shader knows it: GLSL has no words, only numbers. */
export function restCode(rest: Rest): number {
  if (rest === undefined) return 0;
  return rest === 'start' ? 1 : 2;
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
  // The share of a trip's time spent speeding up or slowing down.
  uniform float uSuction;
  // How long a capsule takes to grow where it starts, or to shrink where it
  // ends, in seconds.
  uniform float uAppear;

  struct Leg {
    float row;
    // 1 from the start of the curve to its end, -1 the other way.
    float way;
    // How far to the right of the middle, in world units.
    float lane;
    // In seconds.
    float duration;
    // 0 nowhere, 1 at its start, 2 at its end.
    float rest;
  };

  struct Pose {
    vec3 position;
    vec3 direction;
    float scale;
  };

  float suction(float share) {
    // At full speed at once. The first formula below would divide by 0, and
    // rounding can make a share a hair less than 0, which is where it is used.
    if (uSuction == 0.0) return share;
    return share < uSuction
      ? share * share / (uSuction * (2.0 - uSuction))
      : (2.0 * share - uSuction) / (2.0 - uSuction);
  }

  float ease(float share, float rest) {
    if (rest == 1.0) return suction(share);
    if (rest == 2.0) return 1.0 - suction(1.0 - share);
    return share;
  }

  Pose poseOnLeg(Leg leg, float seconds) {
    float time = clamp(seconds, 0.0, leg.duration);
    float travelled = clamp(ease(time / leg.duration, leg.rest), 0.0, 1.0);
    float along = leg.way < 0.0 ? 1.0 - travelled : travelled;

    // The two samples it is between, and how far from the first to the second.
    int samples = textureSize(uCurves, 0).x;
    float place = along * float(samples - 1);
    int column = min(int(place), samples - 2);
    int row = int(leg.row);
    vec3 before = texelFetch(uCurves, ivec2(column, row), 0).xyz;
    vec3 after = texelFetch(uCurves, ivec2(column + 1, row), 0).xyz;

    Pose pose;
    pose.position = mix(before, after, place - float(column));
    pose.direction = normalize(after - before) * leg.way;
    if (leg.lane != 0.0) {
      vec3 right = normalize(cross(pose.direction, vec3(0.0, 1.0, 0.0)));
      pose.position += right * leg.lane;
    }

    pose.scale = 1.0;
    if (leg.rest == 1.0) pose.scale = clamp(time / uAppear, 0.0, 1.0);
    if (leg.rest == 2.0) {
      pose.scale = clamp((leg.duration - time) / uAppear, 0.0, 1.0);
    }
    return pose;
  }
`;
