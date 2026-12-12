import { build } from 'esbuild';
import { rm } from 'node:fs/promises';

// Keep the source tree directly runnable. In releases, avoid a separate file
// lookup and read for every module on the way to the first frame.
export default async function bundle() {
  const outdir = '.bundle';
  await rm(outdir, { recursive: true, force: true });
  const common = { bundle: true, format: 'esm', target: 'es2023', minify: true, outbase: 'src', outdir };
  await Promise.all([
    build({ ...common, entryPoints: ['src/main/main.js'], platform: 'node', packages: 'external', splitting: true }),
    build({ ...common, entryPoints: ['src/renderer/app.js'], platform: 'browser' }),
  ]);
}
