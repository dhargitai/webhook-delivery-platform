// @vitest-environment node
import { fileURLToPath } from 'node:url';
import { build } from 'vite';
import { describe, expect, it } from 'vitest';

const fromHere = (path: string) =>
  fileURLToPath(new URL(path, import.meta.url));

describe('the retry policy in a browser bundle', () => {
  // The platform's policy is server code that happens to need nothing from
  // Node. An import added to it there would only fail here, in the browser.
  it('needs no Node module', async () => {
    const result = await build({
      configFile: false,
      logLevel: 'silent',
      resolve: {
        alias: {
          '@wdp/core/retry-policy': fromHere(
            '../../../../libs/core/src/retry-policy.ts',
          ),
        },
      },
      build: {
        write: false,
        lib: { entry: fromHere('./retry-schedule.ts'), formats: ['es'] },
      },
    });

    const outputs = Array.isArray(result) ? result : [result];
    const chunks = outputs
      .flatMap((bundle) => ('output' in bundle ? bundle.output : []))
      .filter((file) => file.type === 'chunk');
    const modules = chunks.flatMap((chunk) => chunk.moduleIds);

    expect(modules.some((id) => id.endsWith('retry-policy.ts'))).toBe(true);
    // Vite swaps a Node module for this empty stand-in, which breaks on use.
    expect(modules.filter((id) => id.includes('browser-external'))).toEqual([]);
    expect(chunks.flatMap((chunk) => chunk.imports)).toEqual([]);
  });
});
