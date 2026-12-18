import { describe, expect, it } from 'vitest';
import { sceneEventType } from './scenes.js';

describe('sceneEventType', () => {
  it("gives each run its own event types, so an earlier run's endpoints never receive a later run's events", () => {
    const first = ([1, 2, 3] as const).map((scene) =>
      sceneEventType('demo-a', scene),
    );
    const second = ([1, 2, 3] as const).map((scene) =>
      sceneEventType('demo-b', scene),
    );

    expect(new Set([...first, ...second]).size).toBe(6);
  });

  it('names the scene and the run, for whoever reads the log', () => {
    expect(sceneEventType('demo-mxsrtok8', 1)).toBe(
      'demo.outage.demo-mxsrtok8',
    );
    expect(sceneEventType('demo-mxsrtok8', 2)).toBe('demo.crash.demo-mxsrtok8');
    expect(sceneEventType('demo-mxsrtok8', 3)).toBe(
      'demo.idempotency.demo-mxsrtok8',
    );
  });
});
