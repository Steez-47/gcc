// Prints the CHANGELOG.md section for a version, for a GitHub release's notes.
//   node scripts/release-notes.js 2.0.0
import { readFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';

/** The body under `## [version]`, or '' if the changelog has none. */
export function releaseNotes(changelog, version) {
  const lines = changelog.split(/\r?\n/);
  const start = lines.findIndex((line) => line.startsWith(`## [${version}]`));
  if (start < 0) return '';
  const length = lines.slice(start + 1).findIndex((line) => /^## |^\[[^\]]+\]: /.test(line));
  return lines.slice(start + 1, length < 0 ? undefined : start + 1 + length).join('\n').trim();
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  const notes = releaseNotes(readFileSync(new URL('../CHANGELOG.md', import.meta.url), 'utf8'), process.argv[2]);
  if (!notes) {
    console.error(`CHANGELOG.md has no section for ${process.argv[2]}`);
    process.exit(1);
  }
  console.log(notes);
}
