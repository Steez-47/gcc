// Prints the CHANGELOG.md section for a version, for a GitHub release's notes.
//   node scripts/release-notes.js 2.0.0
import { readFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
import { releaseNotes } from '../src/core/changelog.js';

export { releaseNotes };

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  const notes = releaseNotes(readFileSync(new URL('../CHANGELOG.md', import.meta.url), 'utf8'), process.argv[2]);
  if (!notes) {
    console.error(`CHANGELOG.md has no section for ${process.argv[2]}`);
    process.exit(1);
  }
  console.log(notes);
}
