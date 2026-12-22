import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { releaseNotes } from '../scripts/release-notes.js';

const sample = '# Changelog\n\n## [Unreleased]\n\n## [1.1.0] - 2026-01-02\n\n### Added\n\n- Two.\n\n## [1.0.0] - 2026-01-01\n\n- One.\n\n[1.0.0]: https://example.com\n';

test('release notes are the section for that version only', () => {
  assert.equal(releaseNotes(sample, '1.1.0'), '### Added\n\n- Two.');
  assert.equal(releaseNotes(sample, '1.0.0'), '- One.');
  assert.equal(releaseNotes(sample, '9.9.9'), '');
});

test('the changelog has notes for the released versions', () => {
  const changelog = readFileSync(new URL('../CHANGELOG.md', import.meta.url), 'utf8');
  for (const version of ['1.0.0', '1.1.0', '1.2.0', '2.0.0', '3.0.0', '3.1.0', '3.2.0']) assert.ok(releaseNotes(changelog, version), version);
});
