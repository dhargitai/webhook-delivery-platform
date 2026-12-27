import { describe, expect, it } from 'vitest';
import visualizerHtml from '../../visualizer/index.html?raw';
import html from '../index.html?raw';

const parse = (text: string) =>
  new DOMParser().parseFromString(text, 'text/html');
const page = parse(html);
const metaOf = (document: Document, name: string) =>
  document
    .querySelector(`meta[name="${name}"], meta[property="${name}"]`)
    ?.getAttribute('content');
const meta = (name: string) => metaOf(page, name);

/** What a link to the dashboard shows where it is shared. */
describe('the head of the page', () => {
  it('has a title and a description, in a length that is not cut off', () => {
    expect(page.title).toBe('Webhook Delivery Platform');
    expect(meta('og:title')).toBe(page.title);
    const description = meta('description') ?? '';
    expect(description.length).toBeGreaterThan(70);
    expect(description.length).toBeLessThanOrEqual(160);
    expect(meta('og:description')).toBe(description);
  });

  it('shows the same picture as the visualizer, by its full address', () => {
    const visualizer = parse(visualizerHtml);
    expect(meta('og:image')).toMatch(/^https:\/\/.+\.jpg$/);
    for (const name of [
      'og:image',
      'og:image:width',
      'og:image:height',
      'og:image:alt',
      'twitter:card',
    ]) {
      expect(meta(name)).toBeTruthy();
      expect(meta(name)).toBe(metaOf(visualizer, name));
    }
  });

  it('names no address, or a shared invite link would lose its code', () => {
    // Every route gets this same page, /try?invite=... too, and whoever shows a
    // link may replace it with the address that the page gives.
    expect(meta('og:url')).toBeUndefined();
    expect(page.querySelector('link[rel="canonical"]')).toBeNull();
  });
});
