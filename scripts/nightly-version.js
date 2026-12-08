// Prints the version number for a nightly build. Used by the Nightly workflow.
// Usage: node scripts/nightly-version.js <latest release tag> <run number>
import { readFile } from 'node:fs/promises';
import { nightlyVersion } from '../src/core/updates.js';

const [released, run] = process.argv.slice(2);
const { version } = JSON.parse(await readFile(new URL('../package.json', import.meta.url), 'utf8'));
console.log(nightlyVersion({ version, released, date: new Date(), run: Number(run) || 1 }));
