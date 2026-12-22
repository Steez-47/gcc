// Reads CHANGELOG.md: for the notes on a GitHub release, and for "What's new" in
// the app, so that both say the same thing. Plain Node.

/** The body under `## [version]`, or '' if the changelog has none. */
export function releaseNotes(changelog, version) {
  const lines = changelog.split(/\r?\n/);
  const start = lines.findIndex((line) => line.startsWith(`## [${version}]`));
  if (start < 0) return '';
  const length = lines.slice(start + 1).findIndex((line) => /^## |^\[[^\]]+\]: /.test(line));
  return lines.slice(start + 1, length < 0 ? undefined : start + 1 + length).join('\n').trim();
}

/** "**Undo** covers `more`" -> [{ text: 'Undo', bold: true }, { text: ' covers more', bold: false }] */
function readText(markdown) {
  return markdown
    .replace(/\[([^\]]+)\]\([^)]+\)/g, '$1')
    .replace(/`([^`]+)`/g, '$1')
    .split(/(\*\*[^*]+\*\*)/)
    .filter(Boolean)
    .map((part) => (part.startsWith('**') && part.endsWith('**') ? { text: part.slice(2, -2), bold: true } : { text: part.replace(/\*([^*]+)\*/g, '$1'), bold: false }));
}

/** Notes as [{ title, items }], each item a list of plain and bold text. */
export function readNotes(markdown) {
  const sections = [];
  let item = null;
  const items = [];
  for (const line of markdown.split(/\r?\n/)) {
    const heading = /^#{3,} (.+)/.exec(line);
    const bullet = /^[-*] (.+)/.exec(line);
    if (heading) {
      sections.push({ title: heading[1], items: [] });
      item = null;
    } else if (bullet) {
      if (!sections.length) sections.push({ title: '', items: [] });
      item = { section: sections.at(-1), text: bullet[1] };
      items.push(item);
    } else if (item && /^\s+\S/.test(line)) item.text += ` ${line.trim()}`; // a long one, carried on
    else item = null;
  }
  for (const { section, text } of items) section.items.push(readText(text));
  return sections.filter((section) => section.items.length);
}

/**
 * What is new in `version`. A nightly build has what is still unreleased. Falls
 * back to the latest release written up, for a copy run from source.
 */
export function whatsNew(changelog, version) {
  const written = [...changelog.matchAll(/^## \[(\d+\.\d+\.\d+)\]/gm)].map((match) => match[1]);
  const choices = version.includes('-') ? ['Unreleased', ...written] : [version, 'Unreleased', ...written];
  for (const name of choices) {
    const sections = readNotes(releaseNotes(changelog, name));
    if (sections.length) return { version: name === 'Unreleased' ? version : name, sections };
  }
  return { version, sections: [] };
}
