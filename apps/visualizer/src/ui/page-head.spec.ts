import { describe, expect, it } from 'vitest';
import html from '../../index.html?raw';
import { NAME } from '../tuning/page.js';

const page = new DOMParser().parseFromString(html, 'text/html');
const meta = (name: string) =>
  page
    .querySelector(`meta[name="${name}"], meta[property="${name}"]`)
    ?.getAttribute('content');

/** What others show of the page: search engines, and whoever is sent a link. */
describe('the head of the page', () => {
  it('has the name that the page itself shows', () => {
    expect(page.title).toBe(NAME);
    expect(meta('og:title')).toBe(NAME);
  });

  it('says the same everywhere, in a length that is not cut off', () => {
    const description = meta('description') ?? '';
    expect(description.length).toBeGreaterThan(70);
    expect(description.length).toBeLessThanOrEqual(160);
    expect(meta('og:description')).toBe(description);
  });

  it('gives the picture for links with its full address, and describes it', () => {
    // A relative one is ignored by those who fetch it.
    const address = page.querySelector('link[rel="canonical"]');
    expect(address?.getAttribute('href')).toBe(
      'https://dahar.dev/webhook-platform/visualizer/',
    );
    expect(meta('og:url')).toBe(address?.getAttribute('href'));
    expect(meta('og:image')).toBe(`${meta('og:url')}preview.jpg`);
    expect(meta('og:image:alt')).toBeTruthy();
    expect(meta('twitter:card')).toBe('summary_large_image');
  });
});
