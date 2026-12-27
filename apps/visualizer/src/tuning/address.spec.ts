import { afterEach, describe, expect, it } from 'vitest';
import { numberFromAddress } from './address.js';

const open = (query: string) => window.history.replaceState(null, '', query);
const places = () => numberFromAddress('places', { fallback: 100, max: 500 });

describe('numberFromAddress', () => {
  afterEach(() => open('/'));

  it('reads a number, and keeps it within its limits', () => {
    open('/?places=5');
    expect(places()).toBe(5);
    open('/?places=9999');
    expect(places()).toBe(500);
    open('/?places=-3');
    expect(places()).toBe(0);
  });

  it('falls back when there is none, or nonsense', () => {
    expect(places()).toBe(100);
    open('/?places=many');
    expect(places()).toBe(100);
  });
});
