import { EventEmitter } from 'node:events';
import { NotFoundException, UnauthorizedException } from '@nestjs/common';
import type { Response } from 'express';
import { describe, expect, it } from 'vitest';
import { ChaosController } from './chaos.controller.js';
import { ProcessKiller } from './process-killer.js';

const TOKEN = 'a-chaos-token-of-at-least-32-characters';

class FakeProcessKiller extends ProcessKiller {
  kills = 0;

  killSelf(): void {
    this.kills += 1;
  }
}

/** Just enough of a response: the controller waits for it to finish. */
function fakeResponse(): Response & { finish(): void } {
  const emitter = new EventEmitter();
  return Object.assign(emitter as unknown as Response, {
    finish: () => {
      emitter.emit('finish');
    },
  });
}

function controller(chaosToken: string | undefined) {
  const killer = new FakeProcessKiller();
  return { killer, chaos: new ChaosController({ chaosToken }, killer) };
}

describe('ChaosController', () => {
  it('kills the process once the response has been sent, for the right token', () => {
    const { killer, chaos } = controller(TOKEN);
    const res = fakeResponse();

    chaos.kill(`Bearer ${TOKEN}`, res);

    expect(killer.kills).toBe(0);
    res.finish();
    expect(killer.kills).toBe(1);
  });

  it.each([
    ['a wrong token', `Bearer ${TOKEN}x`],
    ['a token of another length', 'Bearer short'],
    ['the token without the Bearer scheme', TOKEN],
    ['no header', undefined],
  ])('refuses %s with 401 and kills nothing', (_name, header) => {
    const { killer, chaos } = controller(TOKEN);
    const res = fakeResponse();

    expect(() => chaos.kill(header, res)).toThrow(UnauthorizedException);
    res.finish();
    expect(killer.kills).toBe(0);
  });

  it('is not there at all while no token is configured', () => {
    const { killer, chaos } = controller(undefined);
    const res = fakeResponse();

    expect(() => chaos.kill('Bearer anything', res)).toThrow(NotFoundException);
    res.finish();
    expect(killer.kills).toBe(0);
  });
});
